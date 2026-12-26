#!/usr/bin/env python3
"""
vn_calibrator.py — Lớp hiệu chỉnh nhân trắc học 3D Dual-Head cho thể trạng người Việt / Châu Á
(AnthCalibNet v3: Head A With-HW + Head B Dedicated Image-Only)

Rẽ nhánh nghiêm ngặt:
1. region == "international" (Âu – Mỹ / Quốc tế):
   -> GIỮ NGUYÊN 100% số đo SMPLer-X gốc (không hiệu chỉnh).
2. region == "vn_asia" (Việt Nam / Châu Á):
   - Có nhập đủ Chiều cao & Cân nặng (has_hw = True)
     -> Head A (with_hw): input [gender, H, W, BMI, 11 smpl_*], OOF MAE ~ 1.28 cm.
   - Bỏ trống Chiều cao hoặc Cân nặng (Chỉ ảnh 1 chạm, has_hw = False)
     -> Head B (image_only): input CHỈ [gender, 11 img_*] — TUYỆT ĐỐI không dùng cân nặng ảo 81 kg
        của SMPLer-X! Kèm ước lượng lại chiều cao / cân nặng hợp lý theo thể trạng VN.
        OOF MAE giảm từ 6.48 cm -> ~3.1 cm (giảm >50% sai số).
"""
import os
import time
from typing import Any, Dict, Optional, Tuple

import numpy as np
import torch
import torch.nn as nn

METRICS_ORDER = [
    ("chest", "vong_nguc"),
    ("waist", "vong_eo"),
    ("hip", "vong_hong"),
    ("shoulder", "rong_vai"),
    ("sleeve", "dai_tay_ao"),
    ("bicep", "vong_bap_tay"),
    ("wrist", "vong_co_tay"),
    ("thigh", "vong_dui"),
    ("calf", "vong_bap_chan"),
    ("ankle", "vong_co_chan"),
    ("inseam", "dai_chan_inseam"),
]


class ResidualBlock(nn.Module):
    def __init__(self, dim: int, dropout: float = 0.15):
        super().__init__()
        self.block = nn.Sequential(
            nn.Linear(dim, dim),
            nn.LayerNorm(dim),
            nn.SiLU(),
            nn.Dropout(dropout),
            nn.Linear(dim, dim),
            nn.LayerNorm(dim),
        )
        self.act = nn.SiLU()

    def forward(self, x):
        return self.act(x + self.block(x))


class AnthCalibNet(nn.Module):
    """Kiến trúc v3 (1 ResidualBlock, tương thích ngược)."""
    def __init__(self, in_dim: int = 15, hidden_dim: int = 64, out_dim: int = 11, dropout: float = 0.15):
        super().__init__()
        self.input_proj = nn.Sequential(
            nn.Linear(in_dim, hidden_dim),
            nn.LayerNorm(hidden_dim),
            nn.SiLU(),
            nn.Dropout(dropout),
        )
        self.res1 = ResidualBlock(hidden_dim, dropout=dropout)
        self.head = nn.Linear(hidden_dim, out_dim)

    def forward(self, x):
        return self.head(self.res1(self.input_proj(x)))


class AnthCalibNetV4(nn.Module):
    """Kiến trúc v4 (2 ResidualBlocks, Pre-train trên 11 cột chu vi thật ANSUR II -> Fine-tune VN)."""
    def __init__(self, in_dim: int = 15, hidden_dim: int = 64, out_dim: int = 11, dropout: float = 0.18):
        super().__init__()
        self.in_proj = nn.Sequential(
            nn.Linear(in_dim, hidden_dim),
            nn.LayerNorm(hidden_dim),
            nn.SiLU(),
        )
        self.res1 = ResidualBlock(hidden_dim, dropout=dropout)
        self.res2 = ResidualBlock(hidden_dim, dropout=dropout)
        self.head = nn.Linear(hidden_dim, out_dim)

    def forward(self, x):
        h = self.in_proj(x)
        h = self.res1(h)
        h = self.res2(h)
        return self.head(h)


def _build_calib_model(state_dict: Dict[str, Any], in_dim: int, hidden_dim: int, out_dim: int, dropout: float = 0.18) -> nn.Module:
    if "in_proj.0.weight" in state_dict or "res2.block.0.weight" in state_dict:
        model: nn.Module = AnthCalibNetV4(in_dim=in_dim, hidden_dim=hidden_dim, out_dim=out_dim, dropout=dropout)
    else:
        model = AnthCalibNet(in_dim=in_dim, hidden_dim=hidden_dim, out_dim=out_dim, dropout=dropout)
    model.load_state_dict(state_dict)
    model.eval()
    return model


_CACHE: Dict[str, Any] = {
    "loaded": False,
    "model_hw": None,
    "model_img": None,
    "ckpt": None,
    "error": None,
}


def normalize_region(region: Optional[str]) -> str:
    raw = (region or "vn_asia").strip().lower()
    if raw in ("international", "western", "eu", "us", "uk", "eu_us", "global", "raw"):
        return "international"
    return "vn_asia"


def load_vn_calibrator(models_dir: str) -> bool:
    if _CACHE["loaded"]:
        return _CACHE["model_hw"] is not None

    candidates = [
        os.path.join(models_dir, "anth_calib_net_vn.pt"),
        os.path.join(os.path.dirname(os.path.abspath(__file__)), "anth_calib_net_vn.pt"),
    ]
    model_path = next((p for p in candidates if os.path.exists(p)), None)
    _CACHE["loaded"] = True
    if not model_path:
        _CACHE["error"] = f"Không tìm thấy anth_calib_net_vn.pt tại {candidates}"
        return False

    try:
        ckpt = torch.load(model_path, map_location="cpu", weights_only=False)
        model_hw = _build_calib_model(
            ckpt["state_dict"],
            in_dim=int(ckpt["in_dim"]),
            hidden_dim=int(ckpt["hidden_dim"]),
            out_dim=int(ckpt["out_dim"]),
            dropout=0.18,
        )

        model_img = None
        img_cfg = ckpt.get("image_only_head")
        if isinstance(img_cfg, dict) and "state_dict" in img_cfg:
            model_img = _build_calib_model(
                img_cfg["state_dict"],
                in_dim=int(img_cfg["in_dim"]),
                hidden_dim=int(img_cfg["hidden_dim"]),
                out_dim=int(img_cfg["out_dim"]),
                dropout=0.25,
            )

        _CACHE["model_hw"] = model_hw
        _CACHE["model_img"] = model_img
        _CACHE["ckpt"] = ckpt
        _CACHE["error"] = None
        print(
            f"[✓] Đã nạp AnthCalibNet ({ckpt.get('version', 'v3')}) cho khu vực VN/Asia "
            f"[HeadA=OK, HeadB_ImageOnly={'OK' if model_img is not None else 'N/A'}]."
        )
        return True
    except Exception as e:
        _CACHE["error"] = str(e)
        print(f"[!] Không thể nạp AnthCalibNet: {e}")
        return False


def apply_regional_calibration(
    results: Dict[str, Any],
    height_cm_input: Optional[float],
    weight_kg_input: Optional[float],
    gender: Optional[str],
    region: Optional[str],
    models_dir: str,
) -> Tuple[Dict[str, Any], Dict[str, Any]]:
    """
    Rẽ nhánh nghiêm ngặt theo Khu vực + Trạng thái nhập H/W:
    - region == "international": giữ nguyên 100% SMPLer-X gốc (Âu-Mỹ).
    - region == "vn_asia" + có đủ H & W: chạy Head A (with_hw, MAE ~1.28 cm).
    - region == "vn_asia" + thiếu H hoặc W: chạy Head B (image_only, MAE ~3.1 cm,
      tuyệt đối không dùng cân nặng ảo của SMPLer-X!).
    """
    norm_region = normalize_region(region)
    if norm_region != "vn_asia":
        return results, {
            "region": "international",
            "mode": "raw",
            "applied": False,
            "model_version": "smpler_x_raw",
            "reason": "Chế độ Quốc tế (Âu–Mỹ): giữ nguyên số đo SMPLer-X gốc.",
            "latency_ms": 0.0,
        }

    if not load_vn_calibrator(models_dir):
        return results, {
            "region": "vn_asia",
            "mode": "raw",
            "applied": False,
            "model_version": "smpler_x_raw",
            "reason": _CACHE.get("error") or "AnthCalibNet chưa sẵn sàng.",
            "latency_ms": 0.0,
        }

    sd = results.get("so_do_may_mac_cm")
    if not isinstance(sd, dict):
        return results, {
            "region": "vn_asia",
            "mode": "raw",
            "applied": False,
            "model_version": "smpler_x_raw",
            "reason": "Thiếu cấu trúc so_do_may_mac_cm.",
            "latency_ms": 0.0,
        }

    try:
        has_h = height_cm_input is not None and float(height_cm_input) > 0
        has_w = weight_kg_input is not None and float(weight_kg_input) > 0
        has_both_hw = has_h and has_w
        has_partial_hw = has_h != has_w

        g_raw = (gender or "neutral").strip().lower()
        is_female = 1.0 if g_raw in ("female", "nu", "nữ", "f") else 0.0
        smpl_vec = np.array([float(sd[key]) for _, key in METRICS_ORDER], dtype=np.float32)

        # Chặn train-serve skew: nếu chỉ nhập 1 trong 2 (chỉ chiều cao HOẶC chỉ cân nặng),
        # lưới 3D đã được scale ở compute_measurements() -> tuyệt đối không đẩy vào Head B (vốn train trên img_raw).
        if has_partial_hw:
            return results, {
                "region": "vn_asia",
                "mode": "partial_hw_bypass",
                "applied": False,
                "model_version": "smpler_x_partial_hw",
                "reason": "Chỉ nhập 1 trong 2 chỉ số (chiều cao hoặc cân nặng): giữ nguyên lưới 3D đã tối ưu để tránh lệch phân phối Head B.",
                "latency_ms": 0.0,
            }

        ckpt = _CACHE["ckpt"]
        model_hw = _CACHE["model_hw"]
        model_img = _CACHE["model_img"]

        t0 = time.perf_counter()

        if has_both_hw:
            # --- HEAD A: With-HW (Chuẩn xác nhất ±1.3 cm) ---
            h_cm = float(height_cm_input)
            w_kg = float(weight_kg_input)
            bmi = w_kg / ((h_cm / 100.0) ** 2)
            x = np.concatenate([[is_female, h_cm, w_kg, bmi], smpl_vec]).astype(np.float32)
            mean = np.array(ckpt["scaler_mean"], dtype=np.float32)
            scale = np.array(ckpt["scaler_scale"], dtype=np.float32)
            x_norm = (x - mean) / scale
            with torch.no_grad():
                delta = model_hw(torch.from_numpy(x_norm[None, :])).numpy()[0]
            latency_ms = round((time.perf_counter() - t0) * 1000.0, 2)

            calibrated_sd = dict(sd)
            for idx, (_, key) in enumerate(METRICS_ORDER):
                val = float(smpl_vec[idx] + delta[idx])
                calibrated_sd[key] = round(max(10.0, min(180.0, val)), 1)

            out = dict(results)
            out["so_do_may_mac_cm"] = calibrated_sd
            return out, {
                "region": "vn_asia",
                "mode": "with_hw",
                "applied": True,
                "model_version": ckpt.get("version", "v3_dual_head_ansur2_vn"),
                "oof_mae_11_cm": ckpt.get("oof_mae_11_cm"),
                "oof_mae_3main_cm": ckpt.get("oof_mae_3main_cm"),
                "latency_ms": latency_ms,
            }

        # --- HEAD B: Dedicated Image-Only (Không nhập H/W -> KHÔNG dùng cân nặng ảo!) ---
        img_cfg = ckpt.get("image_only_head")
        if model_img is None or not isinstance(img_cfg, dict):
            return results, {
                "region": "vn_asia",
                "mode": "raw",
                "applied": False,
                "model_version": "smpler_x_raw",
                "reason": "Thiếu nhánh Head B (image_only) trong checkpoint.",
                "latency_ms": 0.0,
            }

        x_img = np.concatenate([[is_female], smpl_vec]).astype(np.float32)
        mean_img = np.array(img_cfg["scaler_mean"], dtype=np.float32)
        scale_img = np.array(img_cfg["scaler_scale"], dtype=np.float32)
        x_img_norm = (x_img - mean_img) / scale_img
        with torch.no_grad():
            delta = model_img(torch.from_numpy(x_img_norm[None, :])).numpy()[0]
        latency_ms = round((time.perf_counter() - t0) * 1000.0, 2)

        calibrated_vec = np.clip(smpl_vec + delta, 10.0, 180.0)
        calibrated_sd = dict(sd)
        for idx, (_, key) in enumerate(METRICS_ORDER):
            calibrated_sd[key] = round(float(calibrated_vec[idx]), 1)

        # Ước lượng lại chiều cao / cân nặng hợp lý theo thể trạng VN (thay cho số 81.2 kg ảo của SMPLer-X)
        bio_est = img_cfg.get("bio_estimator")
        if isinstance(bio_est, dict):
            bio_in = np.concatenate([[is_female], calibrated_vec]).astype(np.float32)
            b_mean = np.array(bio_est["scaler_mean"], dtype=np.float32)
            b_scale = np.array(bio_est["scaler_scale"], dtype=np.float32)
            b_coef = np.array(bio_est["coef"], dtype=np.float32)
            b_int = np.array(bio_est["intercept"], dtype=np.float32)
            pred_hw = b_coef @ ((bio_in - b_mean) / b_scale) + b_int
            if not has_h:
                calibrated_sd["chieu_cao"] = round(float(np.clip(pred_hw[0], 140.0, 200.0)), 1)
            if not has_w:
                calibrated_sd["can_nang_uoc_tinh_kg"] = round(float(np.clip(pred_hw[1], 38.0, 120.0)), 1)

        out = dict(results)
        out["so_do_may_mac_cm"] = calibrated_sd
        return out, {
            "region": "vn_asia",
            "mode": "image_only",
            "applied": True,
            "model_version": ckpt.get("version", "v3_dual_head_ansur2_vn"),
            "oof_mae_11_cm": img_cfg.get("oof_mae_11_cm"),
            "oof_mae_3main_cm": img_cfg.get("oof_mae_3main_cm"),
            "latency_ms": latency_ms,
        }
    except Exception as e:
        return results, {
            "region": "vn_asia",
            "mode": "raw",
            "applied": False,
            "model_version": "smpler_x_raw",
            "reason": f"Fallback SMPLer-X gốc do lỗi hiệu chỉnh: {e}",
            "latency_ms": 0.0,
        }
