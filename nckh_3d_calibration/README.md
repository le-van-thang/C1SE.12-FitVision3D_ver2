# FitVision 3D — Thực Nghiệm Tự Train Mô Hình Hiệu Chỉnh Số Đo 3D (NCKH)

Thư mục thực nghiệm **cục bộ (chạy kín trên máy, không đẩy Git)** cho Bài toán 1: **Vietnamese Anthropometric Calibration Network (`AnthCalibNet`)**.

## Cấu trúc thư mục
- `1_extract_real_data.py`: Đọc file Excel `D:\fitvision-3d\TAI_LIEU_NCKH_AI\so_do_nguoi_dung_30_v2.xlsx` và xuất dữ liệu ẩn danh (không tên thật, không ảnh) ra `data/real_subjects_vn.csv`.
- `2_train_and_evaluate.py`: Chạy **Stratified Cross-Validation** (0% Data Leakage) với **Synthetic Data Augmentation** (3.000 mẫu thể trạng Việt Nam từ 1m48–1m98) + **PyTorch Residual MLP (`AnthCalibNet`)**, xuất bảng Ablation Study, biểu đồ Loss/MAE và lưu model `.pt`.
- `3_predict_single.py`: Test chạy suy luận model `models/anth_calib_net_vn.pt` trên CPU (`< 2 ms`).
- `models/anth_calib_net_vn.pt`: Trọng số PyTorch tự train của riêng bạn.
- `results/`: Chứa `ablation_summary.csv`, `per_metric_comparison.csv`, `oof_predictions.csv`, `training_loss_curve.png`, `ablation_mae_comparison.png`.

## Cách chạy lại khi bạn bổ sung thêm người đo thật (ví dụ đủ 30 người)
1. Điền thêm dòng mới (`P16..P30`) vào sheet `DuLieu_30Mau` của file `D:\fitvision-3d\TAI_LIEU_NCKH_AI\so_do_nguoi_dung_30_v2.xlsx`.
2. Mở PowerShell tại `D:\fitvision-3d\nckh_3d_calibration` và chạy:
```powershell
.\.venv\Scripts\python.exe 1_extract_real_data.py
.\.venv\Scripts\python.exe 2_train_and_evaluate.py
```
Toàn bộ model `.pt`, bảng số liệu và biểu đồ sẽ tự động cập nhật trong ~15 giây!
