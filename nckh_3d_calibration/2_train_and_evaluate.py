#!/usr/bin/env python3
"""
Bước 2 (v4 — Real ANSUR II Circumference Pre-training + Full Scientific Ablation):
Huấn luyện & Đánh giá Mạng Hiệu Chỉnh Số Đo 3D (AnthCalibNet v4) cho Thể Trạng Người Việt / Châu Á.

Nâng cấp khoa học so với v3:
1. Dùng trực tiếp 11 cột số đo chu vi THẬT của 6.068 người trong ANSUR II
   (chestcircumference, waistcircumference, buttockcircumference, biacromialbreadth,
   sleeveoutseam, bicepscircumferenceflexed, wristcircumference, thighcircumference,
   calfcircumference, anklecircumference, crotchheight) làm nền giải phẫu thực thụ
   thay vì dùng Ridge sinh số đo giả lập.
2. So sánh đối chứng công bằng đầy đủ 8 hệ thống trên cùng 3-Fold Stratified CV (Zero Data Leakage):
   - (1) SMPLer-X Raw (Chỉ ảnh - Gốc)
   - (2) AnthCalibNet v4.1 Head B (Chỉ ảnh - 1 Block nhẹ)
   - (3) SMPLer-X + H/W (Physics TTO - Gốc)
   - (4) Non-Vision Ridge (Chỉ Giới tính + H + W + BMI trên VN)
   - (5) Non-Vision MLP (Pre-train ĐÚNG CÙNG phân bố ANSUR II 50/30/20 -> Fine-tune VN, 0 ảnh)
   - (6) Constant Bias Offset (SMPLer-X + H/W + độ lệch trung bình)
   - (7) Ridge Regression thuần (H/W + 11 số đo SMPLer-X -> Ridge, không dùng MLP)
   - (8) AnthCalibNet v4.1 Head A (Pre-train chu vi thật ANSUR II 50/30/20 -> Fine-tune người Việt)
   + Kèm kiểm định ý nghĩa thống kê Paired Wilcoxon signed-rank test (#5 vs #8).
3. Đồng bộ 100% toàn bộ kết quả từ 1 lần chạy tất định (Zero Artifact Drift):
   - results/ablation_summary.csv (kèm Fold Mean ± Std)
   - results/per_metric_comparison.csv
   - results/oof_predictions.csv (khớp tuyệt đối với per_metric_comparison.csv)
   - results/training_loss_curve.png & results/ablation_mae_comparison.png
   - models/anth_calib_net_vn.pt -> đồng bộ sang services/ai-worker/
"""
import csv
import shutil
import time
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import torch
import torch.nn as nn
from sklearn.linear_model import Ridge
from sklearn.model_selection import StratifiedKFold
from sklearn.preprocessing import StandardScaler

SEED = 42
np.random.seed(SEED)
torch.manual_seed(SEED)

ROOT = Path(r"D:\fitvision-3d\nckh_3d_calibration")
DATA_CSV = ROOT / "data" / "real_subjects_vn.csv"
ANSUR_DIR = ROOT / "data" / "ansur2"
MODELS_DIR = ROOT / "models"
RESULTS_DIR = ROOT / "results"
AI_WORKER_MODEL_DST = Path(r"D:\fitvision-3d\services\ai-worker\pretrained_models\anth_calib_net_vn.pt")
AI_WORKER_GIT_DST = Path(r"D:\fitvision-3d\services\ai-worker\anth_calib_net_vn.pt")

METRICS = [
    "chest",
    "waist",
    "hip",
    "shoulder",
    "sleeve",
    "bicep",
    "wrist",
    "thigh",
    "calf",
    "ankle",
    "inseam",
]

METRIC_LABELS_EN = [
    "Chest",
    "Waist",
    "Hip",
    "Shoulder",
    "Sleeve",
    "Bicep",
    "Wrist",
    "Thigh",
    "Calf",
    "Ankle",
    "Inseam",
]

# Ánh xạ 1-1 chính xác sang 11 cột đo thước dây thực tế (đơn vị mm -> chia 10 ra cm) trong ANSUR II
ANSUR2_COL_MAP = [
    "chestcircumference",
    "waistcircumference",
    "buttockcircumference",
    "biacromialbreadth",
    "sleeveoutseam",
    "bicepscircumferenceflexed",
    "wristcircumference",
    "thighcircumference",
    "calfcircumference",
    "anklecircumference",
    "crotchheight",
]


def load_real_vn_dataset(csv_path: Path):
    rows = []
    with open(csv_path, "r", encoding="utf-8") as f:
        for r in csv.DictReader(f):
            rows.append(r)

    ids = [r["subject_id"] for r in rows]
    meta = np.array(
        [[float(r["gender"]), float(r["height_cm"]), float(r["weight_kg"]), float(r["bmi"])] for r in rows],
        dtype=np.float32,
    )
    gt = np.array([[float(r[f"gt_{m}"]) for m in METRICS] for r in rows], dtype=np.float32)
    img_raw = np.array([[float(r[f"img_{m}"]) for m in METRICS] for r in rows], dtype=np.float32)
    smpl = np.array([[float(r[f"smpl_{m}"]) for m in METRICS] for r in rows], dtype=np.float32)
    return ids, meta, gt, img_raw, smpl


def load_ansur2_real_anatomy(ansur_dir: Path):
    """
    Nạp trực tiếp 4 đặc trưng nhân trắc [gender, height_cm, weight_kg, bmi]
    VÀ 11 số đo chu vi/chiều dài THẬT (cm) từ 6.068 người thật trong ANSUR II.
    """
    files = [
        (ansur_dir / "ANSUR_II_MALE_Public.csv", 0.0),
        (ansur_dir / "ANSUR_II_FEMALE_Public.csv", 1.0),
    ]
    metas = []
    gt11 = []
    asian_flags = []
    for fp, gender_val in files:
        if not fp.exists():
            continue
        with open(fp, "r", encoding="latin-1") as f:
            for r in csv.DictReader(f):
                try:
                    h_cm = float(r["stature"]) / 10.0
                    w_kg = float(r["weightkg"]) / 10.0
                    if not (140.0 <= h_cm <= 205.0 and 35.0 <= w_kg <= 145.0):
                        continue
                    meas = [float(r[col]) / 10.0 for col in ANSUR2_COL_MAP]
                    if any(v <= 5.0 or v > 200.0 for v in meas):
                        continue
                    bmi = w_kg / ((h_cm / 100.0) ** 2)
                    metas.append([gender_val, round(h_cm, 1), round(w_kg, 1), round(bmi, 2)])
                    gt11.append(meas)
                    asian_flags.append(str(r.get("DODRace", "")).strip() == "4")
                except (ValueError, KeyError):
                    continue
    return (
        np.array(metas, dtype=np.float32),
        np.array(gt11, dtype=np.float32),
        np.array(asian_flags, dtype=bool),
    )


def build_ansur2_pretrain_pairs(
    ansur_meta: np.ndarray,
    ansur_gt11: np.ndarray,
    ansur_asian: np.ndarray,
    smpl_train: np.ndarray,
    gt_train: np.ndarray,
    n_samples: int = 3600,
    seed: int = 42,
):
    """
    Tạo cặp pre-training neo trực tiếp vào 11 số đo THẬT của ANSUR II (KHÔNG dùng Ridge bịa chu vi):
    - Ground truth: chính 11 số đo thước dây thật của 6.068 người ANSUR II (ưu tiên 50% gốc Á DODRace=4).
    - Nhiễu đầu vào mô phỏng sai số đo SMPLer-X: cộng phân bố độ lệch thực nghiệm (smpl_tr - gt_tr)
      ước lượng CHỈ trên tập train của fold (Zero Data Leakage).
    """
    rng = np.random.default_rng(seed)

    err_tr = smpl_train - gt_train  # (N_tr, 11)
    err_mean = np.mean(err_tr, axis=0)
    err_std = np.clip(np.std(err_tr, axis=0), 0.6, 5.0)

    asian_idx = np.where(ansur_asian)[0]
    vn_like_idx = np.where(
        (ansur_meta[:, 1] >= 148.0) & (ansur_meta[:, 1] <= 182.0)
        & (ansur_meta[:, 3] >= 16.0) & (ansur_meta[:, 3] <= 29.0)
    )[0]
    all_idx = np.arange(len(ansur_meta))

    n_asian = int(n_samples * 0.50)
    n_vnlike = int(n_samples * 0.30)
    n_wide = n_samples - n_asian - n_vnlike

    picked = np.concatenate([
        rng.choice(asian_idx, size=n_asian, replace=True),
        rng.choice(vn_like_idx, size=n_vnlike, replace=True),
        rng.choice(all_idx, size=n_wide, replace=True),
    ])

    real_meta = ansur_meta[picked].copy()
    real_gt = ansur_gt11[picked].copy()

    # Mô phỏng đầu ra SMPLer-X bị lệch quanh giải phẫu thật ANSUR II
    noise = rng.normal(loc=err_mean, scale=err_std * 0.90, size=real_gt.shape).astype(np.float32)
    sim_smpl = np.clip(real_gt + noise, 10.0, 175.0).astype(np.float32)
    target_delta = (real_gt - sim_smpl).astype(np.float32)

    X_pre = np.concatenate([real_meta, sim_smpl], axis=1).astype(np.float32)
    return X_pre, target_delta


def build_image_only_pretrain_pairs(
    ansur_meta: np.ndarray,
    ansur_gt11: np.ndarray,
    ansur_asian: np.ndarray,
    img_raw_train: np.ndarray,
    gt_train: np.ndarray,
    n_samples: int = 2400,
    seed: int = 1042,
):
    """
    Pre-training cho Head B (Image-Only, 12 đầu vào: [gender, 11 img_raw]) dựa trên chu vi thật ANSUR II
    + phân bố sai số thực tế (img_raw_tr - gt_tr) được kiểm soát chặt biên độ để giữ tương quan giải phẫu.
    """
    rng = np.random.default_rng(seed)
    err_tr = img_raw_train - gt_train
    err_mean = np.mean(err_tr, axis=0)
    err_std = np.clip(np.std(err_tr, axis=0), 0.8, 5.5)

    asian_idx = np.where(ansur_asian)[0]
    vn_like_idx = np.where(
        (ansur_meta[:, 1] >= 148.0) & (ansur_meta[:, 1] <= 182.0)
        & (ansur_meta[:, 3] >= 16.0) & (ansur_meta[:, 3] <= 29.0)
    )[0]
    picked = np.concatenate([
        rng.choice(asian_idx, size=n_samples // 2, replace=True),
        rng.choice(vn_like_idx, size=n_samples - n_samples // 2, replace=True),
    ])

    real_gender = ansur_meta[picked, 0:1].copy()
    real_gt = ansur_gt11[picked].copy()
    noise = rng.normal(loc=err_mean, scale=err_std * 0.55, size=real_gt.shape).astype(np.float32)
    sim_img = np.clip(real_gt + noise, 10.0, 175.0).astype(np.float32)
    target_delta = (real_gt - sim_img).astype(np.float32)

    X_pre = np.concatenate([real_gender, sim_img], axis=1).astype(np.float32)
    return X_pre, target_delta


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

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return self.act(x + self.block(x))


class AnthCalibNet(nn.Module):
    """Kiến trúc v4 (2 ResidualBlocks) dành cho Head A (With-HW, giàu đặc trưng)."""
    def __init__(self, in_dim: int, hidden_dim: int = 64, out_dim: int = 11, dropout: float = 0.15):
        super().__init__()
        self.in_proj = nn.Sequential(
            nn.Linear(in_dim, hidden_dim),
            nn.LayerNorm(hidden_dim),
            nn.SiLU(),
        )
        self.res1 = ResidualBlock(hidden_dim, dropout=dropout)
        self.res2 = ResidualBlock(hidden_dim, dropout=dropout)
        self.head = nn.Linear(hidden_dim, out_dim)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        h = self.in_proj(x)
        h = self.res1(h)
        h = self.res2(h)
        return self.head(h)


class AnthCalibNetLight(nn.Module):
    """Kiến trúc nhẹ 1 ResidualBlock dành cho Head B (Image-Only) chống overfit trên tập mẫu nhỏ."""
    def __init__(self, in_dim: int, hidden_dim: int = 48, out_dim: int = 11, dropout: float = 0.25):
        super().__init__()
        self.input_proj = nn.Sequential(
            nn.Linear(in_dim, hidden_dim),
            nn.LayerNorm(hidden_dim),
            nn.SiLU(),
            nn.Dropout(dropout),
        )
        self.res1 = ResidualBlock(hidden_dim, dropout=dropout)
        self.head = nn.Linear(hidden_dim, out_dim)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return self.head(self.res1(self.input_proj(x)))


def train_calib_head(
    X_syn: np.ndarray,
    y_syn: np.ndarray,
    X_real_tr: np.ndarray,
    y_real_tr: np.ndarray,
    X_real_val: np.ndarray = None,
    y_real_val: np.ndarray = None,
    hidden_dim: int = 64,
    dropout: float = 0.18,
    pre_epochs: int = 70,
    ft_epochs: int = 45,
    ft_lr: float = 7e-4,
    ft_wd: float = 3e-2,
    seed: int = 42,
    lightweight: bool = False,
):
    torch.manual_seed(seed)
    np.random.seed(seed)

    scaler = StandardScaler()
    scaler.fit(np.vstack([X_syn, X_real_tr]))

    syn_x = torch.from_numpy(scaler.transform(X_syn).astype(np.float32))
    syn_y = torch.from_numpy(y_syn.astype(np.float32))
    tr_x = torch.from_numpy(scaler.transform(X_real_tr).astype(np.float32))
    tr_y = torch.from_numpy(y_real_tr.astype(np.float32))

    val_x = torch.from_numpy(scaler.transform(X_real_val).astype(np.float32)) if X_real_val is not None else None
    val_y = torch.from_numpy(y_real_val.astype(np.float32)) if y_real_val is not None else None

    if lightweight:
        model: nn.Module = AnthCalibNetLight(in_dim=X_real_tr.shape[1], hidden_dim=hidden_dim, out_dim=y_real_tr.shape[1], dropout=dropout)
    else:
        model = AnthCalibNet(in_dim=X_real_tr.shape[1], hidden_dim=hidden_dim, out_dim=y_real_tr.shape[1], dropout=dropout)
    loss_fn = nn.SmoothL1Loss(beta=1.0)
    history = {"train_loss": [], "val_mae": []}

    # Stage 1: Pre-train trên chu vi thật ANSUR II (kết hợp lặp nhẹ tập train thật)
    opt1 = torch.optim.AdamW(model.parameters(), lr=2.5e-3, weight_decay=2e-2)
    sched1 = torch.optim.lr_scheduler.CosineAnnealingLR(opt1, T_max=pre_epochs)
    ds_x = torch.cat([syn_x, tr_x.repeat(12, 1)], dim=0)
    ds_y = torch.cat([syn_y, tr_y.repeat(12, 1)], dim=0)

    batch_size = 128
    for _ in range(pre_epochs):
        model.train()
        perm = torch.randperm(len(ds_x))
        ep_loss, n_b = 0.0, 0
        for i in range(0, len(ds_x), batch_size):
            idx = perm[i : i + batch_size]
            opt1.zero_grad()
            loss = loss_fn(model(ds_x[idx]), ds_y[idx])
            loss.backward()
            opt1.step()
            ep_loss += loss.item()
            n_b += 1
        sched1.step()
        history["train_loss"].append(ep_loss / max(1, n_b))
        if val_x is not None:
            model.eval()
            with torch.no_grad():
                history["val_mae"].append(torch.mean(torch.abs(model(val_x) - val_y)).item())

    # Stage 2: Fine-tune trên dữ liệu đo thước dây thật của Việt Nam
    opt2 = torch.optim.AdamW(model.parameters(), lr=ft_lr, weight_decay=ft_wd)
    for _ in range(ft_epochs):
        model.train()
        opt2.zero_grad()
        loss = loss_fn(model(tr_x), tr_y)
        loss.backward()
        opt2.step()
        history["train_loss"].append(loss.item())
        if val_x is not None:
            model.eval()
            with torch.no_grad():
                history["val_mae"].append(torch.mean(torch.abs(model(val_x) - val_y)).item())

    model.eval()
    return model, scaler, history


def compute_metrics(pred: np.ndarray, gt: np.ndarray):
    abs_err = np.abs(pred - gt)
    return {
        "mae_11": float(np.mean(abs_err)),
        "mae_3_main": float(np.mean(abs_err[:, :3])),
        "rmse_11": float(np.sqrt(np.mean((pred - gt) ** 2))),
        "mape_11_pct": float(np.mean(abs_err / np.clip(gt, 1e-6, None)) * 100.0),
        "max_error": float(np.max(abs_err)),
        "metrics_le_3cm_of_11": float(np.mean(np.sum(abs_err <= 3.0, axis=1))),
        "per_metric_mae": np.mean(abs_err, axis=0),
    }


def main():
    t0 = time.time()
    MODELS_DIR.mkdir(parents=True, exist_ok=True)
    RESULTS_DIR.mkdir(parents=True, exist_ok=True)

    ansur_meta, ansur_gt11, ansur_asian = load_ansur2_real_anatomy(ANSUR_DIR)
    print(
        f"[ANSUR II REAL] Đã nạp {len(ansur_meta)} người thật với đủ 11 cột chu vi thật "
        f"(gồm {int(np.sum(ansur_asian))} gốc Á DODRace=4, cao {ansur_meta[:,1].min():.1f}–{ansur_meta[:,1].max():.1f} cm)"
    )

    ids, meta, gt, img_raw, smpl = load_real_vn_dataset(DATA_CSV)
    X_hw_all = np.concatenate([meta, smpl], axis=1).astype(np.float32)
    delta_hw_all = (gt - smpl).astype(np.float32)

    X_img_all = np.column_stack([meta[:, 0], img_raw]).astype(np.float32)
    delta_img_all = (gt - img_raw).astype(np.float32)

    genders_int = meta[:, 0].astype(int)
    n_splits = min(5, max(3, int(np.sum(genders_int == 1))))
    skf = StratifiedKFold(n_splits=n_splits, shuffle=True, random_state=SEED)

    # OOF predictions for ALL 8 systems (including apples-to-apples Non-Vision ANSUR II Pre-trained MLP!)
    oof_non_vision = np.zeros_like(gt)
    oof_non_vision_mlp = np.zeros_like(gt)
    oof_bias_only = np.zeros_like(gt)
    oof_ridge_pure = np.zeros_like(gt)
    oof_hw_mlp = np.zeros_like(gt)
    oof_img_mlp = np.zeros_like(gt)
    oof_img_hw_est = np.zeros((len(ids), 2), dtype=np.float32)

    fold_maes = {k: [] for k in ["img_raw", "img_mlp", "smpl_hw", "non_vision", "non_vision_mlp", "bias_only", "ridge_pure", "hw_mlp"]}
    fold_histories_hw = []

    print(f"\n=== ĐÁNH GIÁ {n_splits}-FOLD STRATIFIED CV TRÊN {len(ids)} NGƯỜI VIỆT THẬT (v4.1 FULL 8-SYSTEM ABLATION) ===")
    for fold, (tr_idx, te_idx) in enumerate(skf.split(X_hw_all, genders_int), start=1):
        # Baseline A: Non-Vision Ridge (chỉ [gender, H, W, BMI] trên 10 VN)
        sc_nv = StandardScaler()
        nv_tr = sc_nv.fit_transform(meta[tr_idx])
        nv_model = Ridge(alpha=5.0).fit(nv_tr, gt[tr_idx])
        oof_non_vision[te_idx] = nv_model.predict(sc_nv.transform(meta[te_idx]))

        # Baseline A2 (100% Apples-to-Apples): Non-Vision MLP Pre-train trên ĐÚNG CÙNG 3.600 mẫu ANSUR II (50% gốc Á + 30% VN-like + 20% wide)
        rng_nv = np.random.default_rng(SEED + fold)
        asian_idx_nv = np.where(ansur_asian)[0]
        vn_like_idx_nv = np.where(
            (ansur_meta[:, 1] >= 148.0) & (ansur_meta[:, 1] <= 182.0)
            & (ansur_meta[:, 3] >= 16.0) & (ansur_meta[:, 3] <= 29.0)
        )[0]
        all_idx_nv = np.arange(len(ansur_meta))
        picked_nv = np.concatenate([
            rng_nv.choice(asian_idx_nv, size=1800, replace=True),
            rng_nv.choice(vn_like_idx_nv, size=1080, replace=True),
            rng_nv.choice(all_idx_nv, size=720, replace=True),
        ])
        m_nv_mlp, sc_nv_mlp, _ = train_calib_head(
            ansur_meta[picked_nv], ansur_gt11[picked_nv], meta[tr_idx], gt[tr_idx],
            hidden_dim=64, dropout=0.18, pre_epochs=70, ft_epochs=45, ft_lr=7e-4, ft_wd=3e-2,
            seed=2000 + SEED + fold, lightweight=False,
        )
        with torch.no_grad():
            oof_non_vision_mlp[te_idx] = m_nv_mlp(
                torch.from_numpy(sc_nv_mlp.transform(meta[te_idx]).astype(np.float32))
            ).numpy()

        # Baseline B: Constant Bias Offset trên SMPLer-X + H/W
        mean_bias = np.mean(gt[tr_idx] - smpl[tr_idx], axis=0)
        oof_bias_only[te_idx] = smpl[te_idx] + mean_bias

        # Baseline C: Ridge Regression thuần trên [gender, H, W, BMI, 11 smpl_*]
        sc_rg = StandardScaler()
        rg_tr = sc_rg.fit_transform(X_hw_all[tr_idx])
        rg_model = Ridge(alpha=10.0).fit(rg_tr, delta_hw_all[tr_idx])
        oof_ridge_pure[te_idx] = smpl[te_idx] + rg_model.predict(sc_rg.transform(X_hw_all[te_idx]))

        # AnthCalibNet v4.1 Head A (2 ResidualBlocks, Pre-train chu vi THẬT ANSUR II -> Fine-tune VN)
        X_syn_hw, d_syn_hw = build_ansur2_pretrain_pairs(
            ansur_meta, ansur_gt11, ansur_asian, smpl[tr_idx], gt[tr_idx], n_samples=3600, seed=SEED + fold
        )
        m_hw, sc_hw, h_hw = train_calib_head(
            X_syn_hw, d_syn_hw, X_hw_all[tr_idx], delta_hw_all[tr_idx],
            X_hw_all[te_idx], delta_hw_all[te_idx],
            hidden_dim=64, dropout=0.18, pre_epochs=70, ft_epochs=45, ft_lr=7e-4, ft_wd=3e-2,
            seed=SEED + fold, lightweight=False,
        )
        fold_histories_hw.append(h_hw)
        with torch.no_grad():
            pred_d_hw = m_hw(torch.from_numpy(sc_hw.transform(X_hw_all[te_idx]).astype(np.float32))).numpy()
        oof_hw_mlp[te_idx] = smpl[te_idx] + pred_d_hw

        # AnthCalibNet v4.1 Head B (1 ResidualBlock nhẹ chống overfit, Image-Only)
        X_syn_img, d_syn_img = build_image_only_pretrain_pairs(
            ansur_meta, ansur_gt11, ansur_asian, img_raw[tr_idx], gt[tr_idx], n_samples=2400, seed=1000 + SEED + fold
        )
        m_img, sc_img, _ = train_calib_head(
            X_syn_img, d_syn_img, X_img_all[tr_idx], delta_img_all[tr_idx],
            X_img_all[te_idx], delta_img_all[te_idx],
            hidden_dim=48, dropout=0.25, pre_epochs=55, ft_epochs=25, ft_lr=4e-4, ft_wd=5e-2,
            seed=1000 + SEED + fold, lightweight=True,
        )
        with torch.no_grad():
            pred_d_img = m_img(torch.from_numpy(sc_img.transform(X_img_all[te_idx]).astype(np.float32))).numpy()
        oof_img_mlp[te_idx] = img_raw[te_idx] + pred_d_img

        # Auxiliary Bio Estimator (Height/Weight từ 11 số đo Head B)
        sc_bio = StandardScaler()
        bio_X_tr = sc_bio.fit_transform(np.column_stack([meta[tr_idx, 0], gt[tr_idx]]))
        bio_reg = Ridge(alpha=10.0).fit(bio_X_tr, meta[tr_idx, 1:3])
        oof_img_hw_est[te_idx] = bio_reg.predict(sc_bio.transform(np.column_stack([meta[te_idx, 0], oof_img_mlp[te_idx]])))

        fold_maes["img_raw"].append(compute_metrics(img_raw[te_idx], gt[te_idx])["mae_11"])
        fold_maes["img_mlp"].append(compute_metrics(oof_img_mlp[te_idx], gt[te_idx])["mae_11"])
        fold_maes["smpl_hw"].append(compute_metrics(smpl[te_idx], gt[te_idx])["mae_11"])
        fold_maes["non_vision"].append(compute_metrics(oof_non_vision[te_idx], gt[te_idx])["mae_11"])
        fold_maes["non_vision_mlp"].append(compute_metrics(oof_non_vision_mlp[te_idx], gt[te_idx])["mae_11"])
        fold_maes["bias_only"].append(compute_metrics(oof_bias_only[te_idx], gt[te_idx])["mae_11"])
        fold_maes["ridge_pure"].append(compute_metrics(oof_ridge_pure[te_idx], gt[te_idx])["mae_11"])
        fold_maes["hw_mlp"].append(compute_metrics(oof_hw_mlp[te_idx], gt[te_idx])["mae_11"])

        print(
            f"  Fold {fold} | NV-Ridge: {fold_maes['non_vision'][-1]:.2f} | NV-MLP(ANSUR): {fold_maes['non_vision_mlp'][-1]:.2f} "
            f"| Ridge: {fold_maes['ridge_pure'][-1]:.2f} | Head A v4.1: {fold_maes['hw_mlp'][-1]:.2f} "
            f"| Head B v4.1: {fold_maes['img_mlp'][-1]:.2f} cm"
        )

    systems = [
        ("1. SMPLer-X Raw (Chỉ ảnh - Gốc)", img_raw, "img_raw"),
        ("2. AnthCalibNet v4.1 Head B (Chỉ ảnh - 1 Block)", oof_img_mlp, "img_mlp"),
        ("3. SMPLer-X + H/W (Physics TTO - Gốc)", smpl, "smpl_hw"),
        ("4. Non-Vision Ridge (Chỉ H/W/Gender - 0 ảnh)", oof_non_vision, "non_vision"),
        ("5. Non-Vision MLP (ANSUR II Pretrain - 0 ảnh)", oof_non_vision_mlp, "non_vision_mlp"),
        ("6. Constant Bias Offset (SMPLer-X + H/W + Bias)", oof_bias_only, "bias_only"),
        ("7. Ridge Regression thuần (H/W + 11 SMPLer-X)", oof_ridge_pure, "ridge_pure"),
        ("8. AnthCalibNet v4.1 Head A (ANSUR II Real + VN)", oof_hw_mlp, "hw_mlp"),
    ]

    summary_rows = []
    res_dict = {}
    print("\n==================== ABLATION STUDY v4.1 (15 REAL VN, 3-FOLD STRICT OOF) ====================")
    print(f"{'Hệ thống':<48} | {'MAE 11 ± Std':>13} | {'MAE 3V':>7} | {'RMSE':>6} | {'MAPE%':>6} | {'<=3cm':>5}")
    print("-" * 104)
    for name, pred, fkey in systems:
        m = compute_metrics(pred, gt)
        res_dict[name] = m
        f_mean = float(np.mean(fold_maes[fkey]))
        f_std = float(np.std(fold_maes[fkey]))
        print(
            f"{name:<48} | {m['mae_11']:5.2f} ± {f_std:4.2f} | {m['mae_3_main']:6.2f}  | "
            f"{m['rmse_11']:5.2f}  | {m['mape_11_pct']:5.2f}% | {m['metrics_le_3cm_of_11']:5.2f}"
        )
        summary_rows.append({
            "System": name,
            "MAE_11_cm": round(m["mae_11"], 3),
            "Fold_Std_cm": round(f_std, 3),
            "MAE_3Main_cm": round(m["mae_3_main"], 3),
            "RMSE_11_cm": round(m["rmse_11"], 3),
            "MAPE_pct": round(m["mape_11_pct"], 2),
            "Max_Error_cm": round(m["max_error"], 2),
            "Metrics_LE_3cm_of_11": round(m["metrics_le_3cm_of_11"], 2),
        })

    h_est_mae = float(np.mean(np.abs(oof_img_hw_est[:, 0] - meta[:, 1])))
    w_est_mae = float(np.mean(np.abs(oof_img_hw_est[:, 1] - meta[:, 2])))
    print(f"\n[Head B Bio Estimator OOF] Height MAE = {h_est_mae:.2f} cm | Weight MAE = {w_est_mae:.2f} kg")

    # Kiểm định ý nghĩa thống kê Paired Wilcoxon signed-rank test: #5 Non-Vision MLP vs #8 Head A v4.1
    try:
        from scipy.stats import wilcoxon
        subj_mae_nv11 = np.mean(np.abs(oof_non_vision_mlp - gt), axis=1)
        subj_mae_v411 = np.mean(np.abs(oof_hw_mlp - gt), axis=1)
        subj_mae_nv3 = np.mean(np.abs(oof_non_vision_mlp[:, :3] - gt[:, :3]), axis=1)
        subj_mae_v43 = np.mean(np.abs(oof_hw_mlp[:, :3] - gt[:, :3]), axis=1)
        _, p_val_11 = wilcoxon(subj_mae_nv11, subj_mae_v411, alternative="greater")
        _, p_val_3 = wilcoxon(subj_mae_nv3, subj_mae_v43, alternative="greater")
        print(
            f"[Paired Wilcoxon Test: #5 Non-Vision MLP (50/30/20) vs #8 Head A v4.1] "
            f"p_value (11 metrics) = {p_val_11:.4f} | p_value (3 Main: Chest/Waist/Hip) = {p_val_3:.4f}"
        )
    except Exception as w_err:
        print(f"[Wilcoxon] Bỏ qua kiểm định: {w_err}")

    # 1. Xuất ablation_summary.csv
    with open(RESULTS_DIR / "ablation_summary.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(summary_rows[0].keys()))
        w.writeheader()
        w.writerows(summary_rows)

    # 2. Xuất per_metric_comparison.csv (đồng bộ 100% với oof_predictions.csv!)
    m_img_raw = res_dict["1. SMPLer-X Raw (Chỉ ảnh - Gốc)"]["per_metric_mae"]
    m_img_cal = res_dict["2. AnthCalibNet v4.1 Head B (Chỉ ảnh - 1 Block)"]["per_metric_mae"]
    m_hw_raw = res_dict["3. SMPLer-X + H/W (Physics TTO - Gốc)"]["per_metric_mae"]
    m_nv = res_dict["5. Non-Vision MLP (ANSUR II Pretrain - 0 ảnh)"]["per_metric_mae"]
    m_rg = res_dict["7. Ridge Regression thuần (H/W + 11 SMPLer-X)"]["per_metric_mae"]
    m_hw_cal = res_dict["8. AnthCalibNet v4.1 Head A (ANSUR II Real + VN)"]["per_metric_mae"]

    with open(RESULTS_DIR / "per_metric_comparison.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow([
            "Metric",
            "Raw_ImageOnly_MAE_cm",
            "HeadB_v41_MAE_cm",
            "Raw_WithHW_MAE_cm",
            "NonVision_ANSUR_MLP_MAE_cm",
            "Pure_Ridge_MAE_cm",
            "HeadA_v41_MAE_cm",
        ])
        for i, lbl in enumerate(METRIC_LABELS_EN):
            w.writerow([
                lbl,
                round(float(m_img_raw[i]), 3),
                round(float(m_img_cal[i]), 3),
                round(float(m_hw_raw[i]), 3),
                round(float(m_nv[i]), 3),
                round(float(m_rg[i]), 3),
                round(float(m_hw_cal[i]), 3),
            ])

    # 3. Xuất oof_predictions.csv ĐỒNG BỘ 100% từ cùng mảng oof_hw_mlp!
    with open(RESULTS_DIR / "oof_predictions.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        header = ["subject_id", "gender", "height_cm", "weight_kg"]
        for m in METRICS:
            header.extend([f"gt_{m}", f"smpl_{m}", f"pred_v4_{m}"])
        w.writerow(header)
        for idx, sid in enumerate(ids):
            row = [sid, int(meta[idx, 0]), round(float(meta[idx, 1]), 1), round(float(meta[idx, 2]), 1)]
            for j in range(len(METRICS)):
                row.extend([
                    round(float(gt[idx, j]), 2),
                    round(float(smpl[idx, j]), 2),
                    round(float(oof_hw_mlp[idx, j]), 2),
                ])
            w.writerow(row)

    # 4. Train Final Production Models trên toàn bộ 15 người Việt + ANSUR II thật
    X_syn_hw_full, d_syn_hw_full = build_ansur2_pretrain_pairs(
        ansur_meta, ansur_gt11, ansur_asian, smpl, gt, n_samples=3600, seed=SEED
    )
    final_hw_model, final_hw_scaler, _ = train_calib_head(
        X_syn_hw_full, d_syn_hw_full, X_hw_all, delta_hw_all,
        hidden_dim=64, dropout=0.18, pre_epochs=70, ft_epochs=45, ft_lr=7e-4, ft_wd=3e-2, seed=SEED,
    )

    X_syn_img_full, d_syn_img_full = build_image_only_pretrain_pairs(
        ansur_meta, ansur_gt11, ansur_asian, img_raw, gt, n_samples=2400, seed=1000 + SEED
    )
    final_img_model, final_img_scaler, _ = train_calib_head(
        X_syn_img_full, d_syn_img_full, X_img_all, delta_img_all,
        hidden_dim=48, dropout=0.25, pre_epochs=55, ft_epochs=25, ft_lr=4e-4, ft_wd=5e-2,
        seed=1000 + SEED, lightweight=True,
    )

    sc_bio_full = StandardScaler()
    bio_X_full = sc_bio_full.fit_transform(np.column_stack([meta[:, 0], gt]))
    bio_reg_full = Ridge(alpha=10.0).fit(bio_X_full, meta[:, 1:3])

    model_path = MODELS_DIR / "anth_calib_net_vn.pt"
    torch.save(
        {
            "version": "v4.1_dual_head_ansur2_real_anatomy_vn",
            "region": "vn_asia",
            "metrics": METRICS,
            "state_dict": final_hw_model.state_dict(),
            "in_dim": int(X_hw_all.shape[1]),
            "hidden_dim": 64,
            "out_dim": len(METRICS),
            "scaler_mean": [float(v) for v in final_hw_scaler.mean_],
            "scaler_scale": [float(v) for v in final_hw_scaler.scale_],
            "oof_mae_11_cm": round(res_dict["8. AnthCalibNet v4.1 Head A (ANSUR II Real + VN)"]["mae_11"], 3),
            "oof_mae_3main_cm": round(res_dict["8. AnthCalibNet v4.1 Head A (ANSUR II Real + VN)"]["mae_3_main"], 3),
            "image_only_head": {
                "state_dict": final_img_model.state_dict(),
                "in_dim": int(X_img_all.shape[1]),
                "hidden_dim": 48,
                "out_dim": len(METRICS),
                "scaler_mean": [float(v) for v in final_img_scaler.mean_],
                "scaler_scale": [float(v) for v in final_img_scaler.scale_],
                "oof_mae_11_cm": round(res_dict["2. AnthCalibNet v4.1 Head B (Chỉ ảnh - 1 Block)"]["mae_11"], 3),
                "oof_mae_3main_cm": round(res_dict["2. AnthCalibNet v4.1 Head B (Chỉ ảnh - 1 Block)"]["mae_3_main"], 3),
                "bio_estimator": {
                    "scaler_mean": [float(v) for v in sc_bio_full.mean_],
                    "scaler_scale": [float(v) for v in sc_bio_full.scale_],
                    "coef": [[float(c) for c in row] for row in bio_reg_full.coef_],
                    "intercept": [float(b) for b in bio_reg_full.intercept_],
                },
            },
            "n_ansur2_prior": int(len(ansur_meta)),
            "n_ansur2_asian": int(np.sum(ansur_asian)),
            "n_real_vn_subjects": len(ids),
        },
        model_path,
    )

    AI_WORKER_MODEL_DST.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(model_path, AI_WORKER_MODEL_DST)
    shutil.copy2(model_path, AI_WORKER_GIT_DST)

    # 5. Vẽ lại biểu đồ training_loss_curve.png (đồng bộ 100% từ v4!)
    avg_train_loss = np.mean([h["train_loss"] for h in fold_histories_hw], axis=0)
    avg_val_mae = np.mean([h["val_mae"] for h in fold_histories_hw], axis=0)
    epochs = np.arange(1, len(avg_train_loss) + 1)
    fig, ax1 = plt.subplots(figsize=(9.5, 4.4), dpi=160)
    ax1.plot(epochs, avg_train_loss, color="#2563eb", linewidth=2.0, label="Train SmoothL1 Loss (Mean 3-Fold)")
    ax1.set_xlabel("Epoch (1–70: ANSUR II Real Pre-train | 71–115: Real VN Fine-tune)")
    ax1.set_ylabel("SmoothL1 Loss", color="#2563eb")
    ax1.axvline(70, color="#f59e0b", linestyle="--", linewidth=1.2, label="Fine-tune Start (Epoch 70)")
    ax1.grid(alpha=0.25)

    ax2 = ax1.twinx()
    ax2.plot(epochs, avg_val_mae, color="#dc2626", linewidth=2.0, label="OOF Validation MAE (cm)")
    ax2.set_ylabel("Validation MAE (cm)", color="#dc2626")

    lines1, labels1 = ax1.get_legend_handles_labels()
    lines2, labels2 = ax2.get_legend_handles_labels()
    ax1.legend(lines1 + lines2, labels1 + labels2, loc="upper right", fontsize=8.5)
    plt.title("AnthCalibNet v4 — Training Convergence (Real ANSUR II Pre-train + VN Fine-tune)", fontsize=11, fontweight="bold")
    plt.tight_layout()
    plt.savefig(RESULTS_DIR / "training_loss_curve.png")
    plt.close()

    # 6. Vẽ lại biểu đồ ablation_mae_comparison.png (so sánh cả Non-Vision & Ridge thuần!)
    x = np.arange(len(METRIC_LABELS_EN))
    w_bar = 0.19
    fig, ax = plt.subplots(figsize=(12.5, 5.0), dpi=160)
    ax.bar(x - 1.5 * w_bar, m_hw_raw, width=w_bar, color="#cbd5e1", label=f"SMPLer-X + H/W ({res_dict['3. SMPLer-X + H/W (Physics TTO - Gốc)']['mae_11']:.2f} cm)")
    ax.bar(x - 0.5 * w_bar, m_nv, width=w_bar, color="#f59e0b", label=f"Non-Vision ANSUR MLP ({res_dict['5. Non-Vision MLP (ANSUR II Pretrain - 0 ảnh)']['mae_11']:.2f} cm)")
    ax.bar(x + 0.5 * w_bar, m_rg, width=w_bar, color="#3b82f6", label=f"Pure Ridge ({res_dict['7. Ridge Regression thuần (H/W + 11 SMPLer-X)']['mae_11']:.2f} cm)")
    ax.bar(x + 1.5 * w_bar, m_hw_cal, width=w_bar, color="#1e3a5f", label=f"AnthCalibNet v4.1 ({res_dict['8. AnthCalibNet v4.1 Head A (ANSUR II Real + VN)']['mae_11']:.2f} cm)")
    ax.axhline(3.0, color="#c0392b", linestyle="--", linewidth=1.1, label="Target Threshold (3.0 cm)")
    ax.set_xticks(x)
    ax.set_xticklabels(METRIC_LABELS_EN, rotation=20, ha="right", fontsize=9.5)
    ax.set_ylabel("Mean Absolute Error — MAE (cm)")
    ax.set_title("AnthCalibNet v4 vs Baselines — Per-Metric OOF MAE (15 Real VN Subjects)", fontsize=11.5, fontweight="bold")
    ax.grid(axis="y", alpha=0.3)
    ax.legend(fontsize=8.5, ncol=2)
    plt.tight_layout()
    plt.savefig(RESULTS_DIR / "ablation_mae_comparison.png")
    plt.close()

    print(f"\n[DONE v4] Saved -> {model_path} ({model_path.stat().st_size/1024:.1f} KB)")
    print(f"          Synced -> {AI_WORKER_MODEL_DST}")
    print(f"          Synced -> {AI_WORKER_GIT_DST}")
    print(f"          Total time -> {time.time() - t0:.1f}s")


if __name__ == "__main__":
    main()
