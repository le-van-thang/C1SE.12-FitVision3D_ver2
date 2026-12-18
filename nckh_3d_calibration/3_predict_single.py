#!/usr/bin/env python3
"""
Bước 3: Script suy luận thử (Inference) cho model tự train anth_calib_net_vn.pt trên CPU (< 2ms).
Dùng để test hiệu chỉnh bất kỳ bộ số đo SMPLer-X nào (hoặc tích hợp vào services/ai-worker sau này).
"""
import time
from pathlib import Path
import numpy as np
import torch
import torch.nn as nn

MODEL_PATH = Path(r"D:\fitvision-3d\nckh_3d_calibration\models\anth_calib_net_vn.pt")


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


def load_calibrator(model_path: Path = MODEL_PATH):
    ckpt = torch.load(model_path, map_location="cpu", weights_only=False)
    model = AnthCalibNet(in_dim=ckpt["in_dim"], hidden_dim=ckpt["hidden_dim"], out_dim=ckpt["out_dim"])
    model.load_state_dict(ckpt["state_dict"])
    model.eval()
    return model, ckpt


def calibrate_measurements(gender: str, height_cm: float, weight_kg: float, smpl_dict: dict):
    model, ckpt = load_calibrator()
    metrics = ckpt["metrics"]
    is_female = 1.0 if gender.strip().lower() in ("female", "nu", "nữ", "f") else 0.0
    bmi = weight_kg / ((height_cm / 100.0) ** 2)
    smpl_vec = np.array([float(smpl_dict[m]) for m in metrics], dtype=np.float32)
    x = np.concatenate([[is_female, height_cm, weight_kg, bmi], smpl_vec]).astype(np.float32)
    x_norm = (x - ckpt["scaler_mean"]) / ckpt["scaler_scale"]

    t0 = time.perf_counter()
    with torch.no_grad():
        delta = model(torch.from_numpy(x_norm[None, :])).numpy()[0]
    elapsed_ms = (time.perf_counter() - t0) * 1000.0

    calibrated = {m: round(float(smpl_vec[i] + delta[i]), 1) for i, m in enumerate(metrics)}
    return calibrated, elapsed_ms


if __name__ == "__main__":
    # Ví dụ test nhanh với 1 đối tượng Nam 1m67, 54kg
    demo_smpl = {
        "chest": 92.0,
        "waist": 79.0,
        "hip": 91.5,
        "shoulder": 41.2,
        "sleeve": 53.5,
        "bicep": 26.8,
        "wrist": 15.8,
        "thigh": 52.0,
        "calf": 34.5,
        "ankle": 21.2,
        "inseam": 74.5,
    }
    out, ms = calibrate_measurements("male", 167.0, 54.0, demo_smpl)
    print(f"=== KẾT QUẢ HIỆU CHỈNH TRÊN CPU ({ms:.2f} ms) ===")
    for k, v in out.items():
        print(f"  {k:<10}: SMPLer-X={demo_smpl[k]:5.1f} cm  ->  Calibrated={v:5.1f} cm")
