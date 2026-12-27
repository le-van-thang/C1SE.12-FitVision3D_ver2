#!/usr/bin/env python3
"""
side_view_calibrator.py — Trích xuất tỷ lệ độ dày cơ thể trước-sau từ ảnh góc nghiêng 90° (Side-View)
bằng OpenCV GrabCut và hiệu chỉnh tuyến tính có kẹp biên an toàn (heuristic) cho vòng Ngực / Eo / Hông.

Thiết kế:
- Hoạt động 100% tùy chọn: chỉ chạy khi người dùng gửi kèm `side_file`.
- Dùng OpenCV GrabCut (không cần tải thêm trọng số nặng, chạy ~50-100ms trên RAM, Zero-Retention).
- Trích xuất 3 tỷ lệ bất biến khoảng cách camera (Depth-to-Height Ratios):
    chest_depth_ratio, waist_depth_ratio, hip_depth_ratio
- Áp dụng hệ số giảm chấn (damping) khi người dùng đã nhập cân nặng để tránh cộng dồn sai số (double-counting).
"""
from typing import Any, Dict, Optional, Tuple
import cv2
import numpy as np


# Tỷ lệ độ dày / chiều cao trung bình chuẩn (ANSUR II + thể trạng VN/Châu Á)
NORM_RATIOS = {
    "male":   {"chest": 0.136, "waist": 0.126, "hip": 0.138},
    "female": {"chest": 0.142, "waist": 0.118, "hip": 0.146},
    "neutral": {"chest": 0.138, "waist": 0.123, "hip": 0.141},
}


def _extract_side_silhouette(img_bgr: np.ndarray, box_xywh: Tuple[float, float, float, float]) -> Optional[np.ndarray]:
    """Tách mặt nạ bóng người góc nghiêng bằng GrabCut trong vùng bounding box."""
    h_img, w_img = img_bgr.shape[:2]
    x, y, w, h = [int(round(v)) for v in box_xywh]
    pad_x = max(8, int(w * 0.08))
    pad_y = max(8, int(h * 0.04))
    x1 = max(0, x - pad_x)
    y1 = max(0, y - pad_y)
    x2 = min(w_img, x + w + pad_x)
    y2 = min(h_img, y + h + pad_y)
    crop = img_bgr[y1:y2, x1:x2]
    if crop.size == 0 or crop.shape[0] < 80 or crop.shape[1] < 30:
        return None

    # Resize nhẹ về chiều cao 360px để GrabCut chạy siêu nhanh (~40ms) và mượt
    target_h = 360
    scale = target_h / float(crop.shape[0])
    target_w = max(40, int(round(crop.shape[1] * scale)))
    small = cv2.resize(crop, (target_w, target_h), interpolation=cv2.INTER_AREA)

    mask = np.zeros((target_h, target_w), np.uint8)
    rect = (
        max(2, int(target_w * 0.06)),
        max(2, int(target_h * 0.02)),
        max(10, int(target_w * 0.88)),
        max(20, int(target_h * 0.96)),
    )
    bgd_model = np.zeros((1, 65), np.float64)
    fgd_model = np.zeros((1, 65), np.float64)
    try:
        cv2.grabCut(small, mask, rect, bgd_model, fgd_model, 3, cv2.GC_INIT_WITH_RECT)
    except Exception:
        return None

    fg_mask = np.where((mask == cv2.GC_FGD) | (mask == cv2.GC_PR_FGD), 255, 0).astype(np.uint8)
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
    fg_mask = cv2.morphologyEx(fg_mask, cv2.MORPH_CLOSE, kernel)
    fg_mask = cv2.morphologyEx(fg_mask, cv2.MORPH_OPEN, kernel)

    # Giữ thành phần liên thông lớn nhất (cơ thể người)
    num_labels, labels, stats, _ = cv2.connectedComponentsWithStats(fg_mask, connectivity=8)
    if num_labels <= 1:
        return None
    largest = 1 + int(np.argmax(stats[1:, cv2.CC_STAT_AREA]))
    clean_mask = np.where(labels == largest, 255, 0).astype(np.uint8)
    return clean_mask


def _slice_depth_px(mask: np.ndarray, y_top: int, y_bot: int, frac_start: float, frac_end: float) -> Optional[float]:
    """Đo bề dày ngang (trước-sau) trung vị của bóng người tại lát cắt giải phẫu."""
    span = max(1, y_bot - y_top)
    r1 = max(0, int(y_top + span * frac_start))
    r2 = min(mask.shape[0], int(y_top + span * frac_end))
    if r2 <= r1:
        return None
    widths = []
    for row in mask[r1:r2]:
        xs = np.where(row > 0)[0]
        if xs.size >= 4:
            widths.append(float(xs[-1] - xs[0]))
    if not widths:
        return None
    return float(np.median(widths))


def apply_side_view_refinement(
    results: Dict[str, Any],
    side_img_bgr: np.ndarray,
    side_box_xywh: Tuple[float, float, float, float],
    gender: str = "neutral",
    has_weight: bool = False,
) -> Tuple[Dict[str, Any], Dict[str, Any]]:
    """
    Hiệu chỉnh độ dày vòng Ngực / Eo / Hông từ ảnh góc nghiêng 90°.
    Nếu người dùng đã nhập cân nặng (has_weight=True), giảm hệ số tinh chỉnh để tránh double-counting.
    Trả về (results_updated, side_view_info).
    """
    mask = _extract_side_silhouette(side_img_bgr, side_box_xywh)
    if mask is None:
        return results, {"applied": False, "reason": "Không tách được đường bao góc nghiêng đủ rõ."}

    ys = np.where(mask > 0)[0]
    if ys.size < 100:
        return results, {"applied": False, "reason": "Vùng bóng người góc nghiêng quá nhỏ."}

    y_top, y_bot = int(ys.min()), int(ys.max())
    person_h_px = float(max(1, y_bot - y_top))

    chest_px = _slice_depth_px(mask, y_top, y_bot, 0.24, 0.29)
    waist_px = _slice_depth_px(mask, y_top, y_bot, 0.39, 0.44)
    hip_px = _slice_depth_px(mask, y_top, y_bot, 0.50, 0.55)
    if chest_px is None or waist_px is None or hip_px is None:
        return results, {"applied": False, "reason": "Thiếu lát cắt ngực/eo/mông ở ảnh nghiêng."}

    chest_ratio = chest_px / person_h_px
    waist_ratio = waist_px / person_h_px
    hip_ratio = hip_px / person_h_px

    # Kiểm tra ngưỡng hợp lý vật lý (tránh ảnh chụp sai góc hoặc quá phồng)
    if not (0.07 <= waist_ratio <= 0.28 and 0.08 <= chest_ratio <= 0.28):
        return results, {
            "applied": False,
            "reason": "Tỷ lệ góc nghiêng ngoài ngưỡng sinh trắc học chuẩn (có thể ảnh chưa đúng góc 90°).",
            "waist_depth_ratio": round(waist_ratio, 4),
        }

    g_norm = str(gender or "neutral").strip().lower()
    if g_norm in ("female", "nu", "nữ", "f"):
        g_key = "female"
    elif g_norm in ("male", "nam", "m"):
        g_key = "male"
    else:
        g_key = "neutral"
    norms = NORM_RATIOS[g_key]

    sd = results.get("so_do_may_mac_cm")
    if not isinstance(sd, dict):
        return results, {"applied": False, "reason": "Thiếu cấu trúc so_do_may_mac_cm."}

    # Đọc đúng key chiều cao từ output của compute_measurements()
    height_cm = float(
        sd.get("chieu_cao")
        or results.get("thong_tin_nhap", {}).get("chieu_cao_nhap_cm")
        or 165.0
    )

    # Ưu tiên so trực tiếp với độ dày trục Z thực tế của chính lưới 3D SMPL-X (triệt tiêu double-counting!)
    mesh_depths = results.get("mesh_depth_ratios")
    use_mesh_ref = (
        isinstance(mesh_depths, dict)
        and all(k in mesh_depths and float(mesh_depths[k]) > 0.05 for k in ("chest", "waist", "hip"))
    )
    ref_ratios = (
        {k: float(mesh_depths[k]) for k in ("chest", "waist", "hip")}
        if use_mesh_ref
        else norms
    )

    # Nếu đã so trực tiếp với độ dày lưới 3D -> chỉ bù phần chênh lệch hình dáng thật (không sợ double-counting BMI)
    damp = 0.65 if use_mesh_ref else (0.45 if has_weight else 1.0)
    raw_d_chest = (chest_ratio - ref_ratios["chest"]) * height_cm * 1.45 * damp
    raw_d_waist = (waist_ratio - ref_ratios["waist"]) * height_cm * 1.65 * damp
    raw_d_hip = (hip_ratio - ref_ratios["hip"]) * height_cm * 1.40 * damp

    max_cm = 3.0 if (use_mesh_ref or has_weight) else 4.5
    max_waist_pos = 4.5 if use_mesh_ref else (3.5 if has_weight else 6.5)
    d_chest = float(np.clip(raw_d_chest, -max_cm, max_cm))
    d_waist = float(np.clip(raw_d_waist, -3.5 if use_mesh_ref else (-3.0 if has_weight else -4.0), max_waist_pos))
    d_hip = float(np.clip(raw_d_hip, -max_cm, max_cm))

    updated_sd = dict(sd)
    updated_sd["vong_nguc"] = round(float(np.clip(float(sd["vong_nguc"]) + d_chest, 60.0, 150.0)), 1)
    updated_sd["vong_eo"] = round(float(np.clip(float(sd["vong_eo"]) + d_waist, 50.0, 150.0)), 1)
    updated_sd["vong_hong"] = round(float(np.clip(float(sd["vong_hong"]) + d_hip, 65.0, 160.0)), 1)

    out = dict(results)
    out["so_do_may_mac_cm"] = updated_sd

    return out, {
        "applied": True,
        "chest_depth_ratio": round(chest_ratio, 4),
        "waist_depth_ratio": round(waist_ratio, 4),
        "hip_depth_ratio": round(hip_ratio, 4),
        "deltas_cm": {
            "vong_nguc": round(d_chest, 2),
            "vong_eo": round(d_waist, 2),
            "vong_hong": round(d_hip, 2),
        },
    }
