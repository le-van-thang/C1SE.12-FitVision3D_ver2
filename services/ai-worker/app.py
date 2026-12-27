#!/usr/bin/env python3
# ==============================================================================
# app.py: Dịch vụ REST API trích xuất số đo may mặc 3D (ISO 8559) bằng FastAPI
# Tự động nạp trước mô hình vào bộ nhớ để suy luận tức thì (< 1.5s/ảnh)
# ==============================================================================

import os
import sys

os.environ["PYTHONUTF8"] = "1"
os.environ["PYTHONIOENCODING"] = "utf-8"
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

import time
import base64
import threading
import numpy as np
import cv2
import torch

from fastapi import FastAPI, UploadFile, File, Form, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from starlette.concurrency import run_in_threadpool
from pydantic import BaseModel
from typing import Optional, Dict, Any
from pathlib import Path
import json

# Nạp các đường dẫn module nội bộ
CURRENT_DIR = os.path.dirname(os.path.abspath(__file__))
MODELS_DIR = os.path.join(CURRENT_DIR, 'pretrained_models')
os.environ["TORCH_HOME"] = MODELS_DIR
os.environ["HF_HOME"] = MODELS_DIR
os.environ["HUGGINGFACE_HUB_CACHE"] = MODELS_DIR
sys.path.insert(0, CURRENT_DIR)
sys.path.insert(0, os.path.join(CURRENT_DIR, 'main'))
sys.path.insert(0, os.path.join(CURRENT_DIR, 'main', 'transformer_utils'))
sys.path.insert(0, os.path.join(CURRENT_DIR, 'data'))
sys.path.insert(0, os.path.join(CURRENT_DIR, 'common'))

from run_measurement import load_detector, load_smpler_x_model, detect_person, extract_3d_mesh, compute_measurements, InvalidSubjectError
from vn_calibrator import load_vn_calibrator, apply_regional_calibration, normalize_region
from side_view_calibrator import apply_side_view_refinement
from kaggle_tryon_engine import run_pose_aligned_tryon

app = FastAPI(
    title="AI-Tailor REST API",
    description="Hệ thống AI trích xuất số đo cơ thể 3D cho may mặc và tư vấn chọn size quần áo tự động theo tiêu chuẩn ISO 8559.",
    version="1.0.0"
)

# Kích hoạt CORS để cho phép các ứng dụng Web/Mobile gọi API (tắt allow_credentials khi wildcard '*')
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

MAX_UPLOAD_BYTES = 25 * 1024 * 1024  # 25 MB
_GPU_INFERENCE_LOCK = threading.Lock()

# Biến toàn cục lưu trữ mô hình nạp sẵn
MODELS = {
    "device": "cuda:0" if torch.cuda.is_available() else "cpu",
    "detector": None,
    "demoer": None,
    "startup_error": None,
}


# Nạp module tính toán kích cỡ may mặc đa hệ (Châu Á, US, EU, UK) chuẩn ISO 8559
from garment_sizing import recommend_garment_sizes, normalize_inseam, SIZE_CHARTS


@app.on_event("startup")
def startup_event():
    """Tự động khởi động và giữ sẵn mô hình trong bộ nhớ đệm (VRAM/RAM)."""
    device = MODELS["device"]
    print(f"[*] Khởi động AI-Tailor Server trên thiết bị: {device}...")
    try:
        MODELS["detector"] = load_detector(device)
        MODELS["demoer"] = load_smpler_x_model("smpler_x_s32", device)
        load_vn_calibrator(MODELS_DIR)
        MODELS["startup_error"] = None
        print("[✓] AI-Tailor Model Cache đã sẵn sàng tiếp nhận yêu cầu.")
    except Exception as e:
        MODELS["startup_error"] = str(e)
        print(f"[!] Cảnh báo nạp mô hình lúc khởi động: {e}")


@app.get("/")
def root():
    return {
        "system": "AI-Tailor 3D Measurement Extraction API",
        "status": "online",
        "device": MODELS["device"],
        "docs_url": "/docs",
        "iso_standard": "ISO 8559-1 (Clothing Anthropometry)"
    }


@app.get("/api/v1/info")
def service_info():
    return {
        "service": "ai-worker",
        "status": "OK" if MODELS["demoer"] is not None else "INITIALIZING",
        "device": MODELS["device"],
        "detector_ready": MODELS["detector"] is not None,
        "model_ready": MODELS["demoer"] is not None,
        "startup_error": MODELS["startup_error"],
        "zero_retention": True,
    }


@app.post("/api/v1/measure")
async def extract_measurements(
    file: UploadFile = File(..., description="File ảnh toàn thân chụp dáng chữ A"),
    side_file: Optional[UploadFile] = File(None, description="Ảnh góc nghiêng 90° (tùy chọn — tăng độ chính xác vòng eo/bụng)"),
    height_cm: Optional[float] = Form(None, description="Chiều cao thực tế (cm) để đạt độ chính xác 100%"),
    weight_kg: Optional[float] = Form(None, description="Cân nặng thực tế (kg) để tinh chỉnh độ dày cơ thể"),
    gender: Optional[str] = Form("neutral", description="Giới tính giải phẫu: neutral, male, hoặc female"),
    region: Optional[str] = Form("vn_asia", description="Khu vực thể trạng: vn_asia (hiệu chỉnh VN/Châu Á) | international (SMPLer-X gốc Âu-Mỹ)")
):
    """
    Endpoint tiếp nhận ảnh và trích xuất bảng số đo may mặc 13 thông số ISO 8559-1.
    """
    if MODELS["demoer"] is None:
        def _safe_lazy_startup():
            with _GPU_INFERENCE_LOCK:
                if MODELS["demoer"] is None:
                    startup_event()
        await run_in_threadpool(_safe_lazy_startup)
    if MODELS["demoer"] is None:
        raise HTTPException(
            status_code=503,
            detail=f"Model SMPLer-X chưa sẵn sàng: {MODELS.get('startup_error') or 'Unknown startup error'}",
        )

    start_time = time.time()

    # Đọc dữ liệu ảnh từ buffer bộ nhớ (giới hạn 25 MB, Zero-Retention)
    try:
        contents = await file.read()
        if len(contents) > MAX_UPLOAD_BYTES:
            raise HTTPException(status_code=413, detail="File ảnh vượt quá giới hạn tối đa 25 MB.")
        nparr = np.frombuffer(contents, np.uint8)
        img = cv2.imdecode(nparr, cv2.IMREAD_COLOR)
        del contents, nparr
        if img is None:
            raise HTTPException(status_code=400, detail="Không thể giải mã file ảnh gửi lên.")
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Lỗi đọc file: {str(e)}")

    side_img = None
    if side_file is not None:
        try:
            side_bytes = await side_file.read()
            if side_bytes and len(side_bytes) <= MAX_UPLOAD_BYTES:
                side_arr = np.frombuffer(side_bytes, np.uint8)
                side_img = cv2.imdecode(side_arr, cv2.IMREAD_COLOR)
                del side_arr
            del side_bytes
        except Exception:
            side_img = None

    device = MODELS["device"]
    demoer = MODELS["demoer"]
    detector = MODELS["detector"]

    def _run_measure_pipeline():
        with _GPU_INFERENCE_LOCK:
            # 1. Phát hiện người trong ảnh
            box_xywh = detect_person(detector, img)

            # 2. Cắt ảnh (RGB chuẩn) và hồi quy vector 3D betas
            betas, _ = extract_3d_mesh(demoer, img, box_xywh, device)

            # 3. Tính toán toàn bộ 13 số đo may mặc ISO 8559-1
            res_meas = compute_measurements(
                betas=betas,
                height_cm_input=height_cm,
                weight_kg_input=weight_kg,
                gender=gender or "neutral",
                device=device
            )

            # 4. Rẽ nhánh hiệu chỉnh theo Khu vực thể trạng (vn_asia -> AnthCalibNet v3 | international -> SMPLer-X gốc)
            res_meas, cal_info = apply_regional_calibration(
                results=res_meas,
                height_cm_input=height_cm,
                weight_kg_input=weight_kg,
                gender=gender or "neutral",
                region=region,
                models_dir=MODELS_DIR,
            )

            # 5. Nếu có gửi kèm ảnh góc nghiêng 90° -> tinh chỉnh độ dày vòng ngực/eo/hông trên RAM (Zero-Retention)
            if side_img is not None:
                try:
                    side_box = detect_person(detector, side_img)
                    res_meas, side_info = apply_side_view_refinement(
                        results=res_meas,
                        side_img_bgr=side_img,
                        side_box_xywh=side_box,
                        gender=gender or "neutral",
                        has_weight=(weight_kg is not None and float(weight_kg) > 0),
                    )
                    cal_info["side_view"] = side_info
                except Exception as side_err:
                    cal_info["side_view"] = {
                        "applied": False,
                        "reason": f"Bỏ qua ảnh nghiêng do lỗi nhận diện: {str(side_err)[:120]}",
                    }
            return res_meas, cal_info

    try:
        results, calibration_info = await run_in_threadpool(_run_measure_pipeline)
    except InvalidSubjectError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Lỗi suy luận AI SMPLer-X: {str(e)}")
    finally:
        del img
        if side_img is not None:
            del side_img

    elapsed_sec = round(time.time() - start_time, 2)
    garment_sizes = recommend_garment_sizes(results, gender=gender)

    return {
        "status": "success",
        "subject_metadata": {
            "gender": gender,
            "region": normalize_region(region),
            "input_height_cm": height_cm,
            "input_weight_kg": weight_kg
        },
        "calibration_info": calibration_info,
        "iso_8559_measurements": results,
        "garment_size_recommendations": garment_sizes,
        "execution_time_seconds": elapsed_sec
    }


@app.post("/api/v1/try-on-2d")
async def virtual_try_on_2d(
    person_image: UploadFile = File(..., description="Ảnh người dùng toàn thân / bán thân"),
    garment_image: Optional[UploadFile] = File(None, description="Ảnh sản phẩm (tùy chọn nếu truyền URL)"),
    garment_image_url: Optional[str] = Form(None, description="URL hoặc data URL ảnh sản phẩm"),
    garment_type: str = Form("upper", description="Loại trang phục: upper | lower | overall (hoặc top | bottom | full)"),
):
    """
    Thử đồ AI 2D (CatVTON) với cơ chế Zero-Retention:
    - Ưu tiên TRYON_COLAB_URL (Google Colab GPU T4) nếu được cấu hình.
    - Mặc định gọi miễn phí qua Hugging Face Space (zhengchong/CatVTON) bằng gradio_client.
    """
    import tempfile
    import requests as http_requests

    t0 = time.time()
    raw_type = (garment_type or "upper").strip().lower()
    cloth_type_map = {
        "top": "upper",
        "upper": "upper",
        "shirt": "upper",
        "polo": "upper",
        "blazer": "upper",
        "bottom": "lower",
        "lower": "lower",
        "pants": "lower",
        "full": "overall",
        "overall": "overall",
        "dress": "overall",
    }
    cloth_type = cloth_type_map.get(raw_type, "upper")

    person_bytes = await person_image.read()
    if not person_bytes:
        raise HTTPException(status_code=400, detail="Thiếu dữ liệu ảnh người dùng.")

    garment_bytes: Optional[bytes] = None
    if garment_image is not None:
        garment_bytes = await garment_image.read()

    if not garment_bytes and garment_image_url:
        g_url = garment_image_url.strip()
        if g_url.startswith("data:image/") and "," in g_url:
            try:
                garment_bytes = base64.b64decode(g_url.split(",", 1)[1])
            except Exception:
                raise HTTPException(status_code=400, detail="Data URL ảnh sản phẩm không hợp lệ.")
        elif g_url.startswith("http://") or g_url.startswith("https://"):
            try:
                resp = http_requests.get(g_url, timeout=15)
                resp.raise_for_status()
                garment_bytes = resp.content
            except Exception as e:
                raise HTTPException(status_code=400, detail=f"Không tải được ảnh sản phẩm từ URL: {str(e)}")

    if not garment_bytes:
        raise HTTPException(status_code=400, detail="Thiếu ảnh sản phẩm (garment_image hoặc garment_image_url).")

    colab_url = os.environ.get("TRYON_COLAB_URL", "").strip().rstrip("/")
    hf_token = os.environ.get("HF_TOKEN", "").strip() or None

    with tempfile.TemporaryDirectory(prefix="fv3d_tryon_") as tmpdir:
        person_path = os.path.join(tmpdir, "person.png")
        garment_path = os.path.join(tmpdir, "garment.png")

        p_arr = np.frombuffer(person_bytes, np.uint8)
        p_img = cv2.imdecode(p_arr, cv2.IMREAD_COLOR)
        g_arr = np.frombuffer(garment_bytes, np.uint8)
        g_img = cv2.imdecode(g_arr, cv2.IMREAD_COLOR)
        if p_img is None or g_img is None:
            raise HTTPException(status_code=400, detail="Không thể giải mã ảnh đầu vào.")

        cv2.imwrite(person_path, p_img)
        cv2.imwrite(garment_path, g_img)

        provider_used = "huggingface:zhengchong/CatVTON"
        result_b64: Optional[str] = None

        # 1. Nếu có TRYON_COLAB_URL (Google Colab FastAPI server)
        if colab_url:
            provider_used = "colab:CatVTON"
            try:
                with open(person_path, "rb") as fp, open(garment_path, "rb") as fg:
                    r = http_requests.post(
                        f"{colab_url}/api/v1/try-on-2d",
                        files={
                            "person_image": ("person.png", fp, "image/png"),
                            "garment_image": ("garment.png", fg, "image/png"),
                        },
                        data={"garment_type": cloth_type},
                        timeout=150,
                    )
                if r.ok:
                    payload = r.json()
                    if payload.get("result_data_url"):
                        return {
                            "status": "success",
                            "result_data_url": payload["result_data_url"],
                            "provider": provider_used,
                            "cloth_type": cloth_type,
                            "execution_time_ms": int((time.time() - t0) * 1000),
                        }
                raise HTTPException(status_code=502, detail=f"Colab Try-On trả về lỗi ({r.status_code}).")
            except HTTPException:
                raise
            except Exception as e:
                raise HTTPException(status_code=502, detail=f"Không kết nối được TRYON_COLAB_URL: {str(e)}")

        # 2. Mặc định gọi Hugging Face Space (miễn phí ZeroGPU: ưu tiên Nymbo/Virtual-Try-On, dự phòng yisol/IDM-VTON)
        try:
            from gradio_client import Client, handle_file

            garment_desc_map = {
                "upper": "Upper body shirt, polo, or jacket",
                "lower": "Lower body trousers or pants",
                "overall": "Full body outfit or dress",
            }
            garment_des = garment_desc_map.get(cloth_type, "Fashion garment")

            hf_errors: list[str] = []
            out_path = None

            for space_id in ("Nymbo/Virtual-Try-On", "yisol/IDM-VTON"):
                try:
                    provider_used = f"huggingface:{space_id}"
                    client = Client(space_id, token=hf_token)
                    res = client.predict(
                        dict={"background": handle_file(person_path), "layers": [], "composite": None},
                        garm_img=handle_file(garment_path),
                        garment_des=garment_des,
                        is_checked=True,
                        is_checked_crop=False,
                        denoise_steps=30,
                        seed=42,
                        api_name="/tryon",
                    )
                    out_path = res[0] if isinstance(res, (list, tuple)) else res
                    if isinstance(out_path, dict):
                        out_path = out_path.get("path") or out_path.get("url")
                    if out_path and os.path.exists(str(out_path)):
                        break
                    out_path = None
                except Exception as hf_err:
                    err_msg = f"{space_id}: {str(hf_err)}"
                    print(f"[TryOn-2D] {err_msg}")
                    hf_errors.append(err_msg)

            if not out_path or not os.path.exists(str(out_path)):
                raise RuntimeError(" | ".join(hf_errors) or "Không nhận được file ảnh kết quả từ Hugging Face Space.")

            try:
                with open(str(out_path), "rb") as f:
                    result_b64 = base64.b64encode(f.read()).decode("ascii")
            finally:
                if os.path.exists(str(out_path)):
                    try:
                        os.remove(str(out_path))
                    except OSError:
                        pass
        except Exception as e:
            # 3. Dự phòng thông minh trên chính Kaggle GPU / Local (Keypoint R-CNN 17 khớp + Seamless Blending / GPU 1 Diffusion)
            print(f"[TryOn-2D] HF Space bận ({e}) -> Chuyển sang Kaggle Local Pose-Aligned HD Engine...")
            try:
                out_bgr, local_provider = run_pose_aligned_tryon(
                    person_bgr=p_img,
                    garment_bgr=g_img,
                    cloth_type=cloth_type,
                    detector=MODELS.get("detector"),
                    detector_device=MODELS.get("device", "cpu"),
                )
                ok_enc, enc_buf = cv2.imencode(".png", out_bgr)
                if not ok_enc:
                    raise RuntimeError("Lỗi mã hóa ảnh PNG đầu ra.")
                result_b64 = base64.b64encode(enc_buf.tobytes()).decode("ascii")
                provider_used = local_provider
            except Exception as local_err:
                raise HTTPException(
                    status_code=503,
                    detail=f"Không thể xử lý AI Try-On 2D ({str(local_err)}).",
                )

        return {
            "status": "success",
            "result_data_url": f"data:image/png;base64,{result_b64}",
            "provider": provider_used,
            "cloth_type": cloth_type,
            "execution_time_ms": int((time.time() - t0) * 1000),
        }


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)
