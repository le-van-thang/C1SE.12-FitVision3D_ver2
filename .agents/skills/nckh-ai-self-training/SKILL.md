---
name: nckh-ai-self-training
description: Lộ trình Nghiên cứu khoa học (NCKH) & tự train AI cho FitVision 3D (Bài toán 1: tự train mạng hiệu chỉnh số đo 3D Anthropometric Calibration Network cho thể trạng người Việt; Bài toán 2: phòng thử đồ webcam 30 FPS MediaPipe AR & Fine-tune LoRA CatVTON/FASHN VTON v1.5 trên Kaggle/Colab/RunPod; so sánh Decart Anywear, FASHN AI, cấu hình máy local). Dùng skill này bất cứ khi nào người dùng hỏi về tự train model 3D/2D, NCKH, fine-tune LoRA, thử đồ webcam, hoặc chọn server GPU free/giá rẻ.
---

# FitVision 3D — Lộ trình Tự Train AI & NCKH (Bộ nhớ chuẩn cho Agent)

> **Lưu ý quan trọng về phạm vi làm việc:** Người dùng muốn nghiên cứu và chạy thử nghiệm **kín trên máy local** (không tự ý commit/push lên GitHub trừ khi người dùng yêu cầu rõ).

## 1. Cấu hình máy Local hiện tại & Hiện trạng dự án
- **Phần cứng máy tính người dùng:** GPU onboard `Intel(R) Iris(R) Xe Graphics` (KHÔNG có GPU NVIDIA rời).
  - Chạy tốt trên máy: Code, train mạng nhẹ (PyTorch MLP / XGBoost / LightGBM), chạy MediaPipe Pose Webcam 30 FPS, chạy Three.js 3D Mannequin, chạy SMPLer-X trên CPU.
  - Không chạy nổi trên máy: Train/chạy model Diffusion Try-On 2D/Video nặng (cần VRAM NVIDIA ≥ 8–16 GB).
- **Hiện trạng code trong repo:**
  - 3D Mannequin Three.js: `apps/web/src/features/avatar3d/MannequinViewer.tsx`, `apps/web/src/features/ecommerce/VellVirtualStudioModal.tsx` (chạy trên trình duyệt, không cần GPU).
  - Đo 3D SMPLer-X: `services/ai-worker/run_measurement.py`, `services/ai-worker/app.py`, đã có sẵn `smpler_x_s32.pth.tar` (384 MB) & `vitpose_small.pth` (97 MB) tại `services/ai-worker/pretrained_models/`. Hiện mới là pretrained + cắt lát toán học/Bio-Penalty, **chưa có lớp mạng tự train hiệu chỉnh**.
  - Thử đồ 2D: đã có khung API `POST /api/v1/try-on-2d` trong `services/ai-worker/app.py` và notebook `services/ai-worker/colab_catvton_server.ipynb`.
- **Video tham khảo của người dùng:** `D:\fitvision-3d\VIDEO _thử _đồ 3d\video thử đồ 3d.mp4` — demo **Anywear của Decart (`anywear.decart.ai`)** dùng model `Lucy VTON` (`lucy-vton-3.6`) chạy Real-time Video Diffusion qua WebRTC (~$0.02/giây, có free credit test tại `platform.decart.ai`, cài `@decartai/sdk`).

---

## 2. Bản chất dữ liệu & Nguyên tắc làm NCKH chuẩn học thuật
- **Nguyên tắc vàng NCKH:** Không ai (kể cả nghiên cứu sinh PhD) train lại từ con số 0 (from scratch) các foundation model hàng triệu ảnh như SMPLer-X hay Decart.
- **Đóng góp khoa học thực thụ (Scientific Contribution):**
  1. **Transfer Learning / Fine-tuning (LoRA)** hoặc **Domain Adaptation** (hiệu chỉnh từ dữ liệu Âu–Mỹ sang thể trạng người Việt Nam).
  2. **Thu thập/tổng hợp dữ liệu ẩn danh (Zero-Privacy-Leak):** Chỉ lưu vector số học (`betas` + số đo thước dây) dạng `.csv`, xóa ảnh ngay; kết hợp dữ liệu công khai (`ANSUR II`, `VITON-HD`) và dữ liệu tổng hợp (`Synthetic Augmentation`).
  3. **Thực nghiệm đối chứng (Ablation Study):** Chia tập Train/Val/Test rõ ràng, vẽ biểu đồ Loss hội tụ, đo chỉ số định lượng (`MAE`, `RMSE` cho 3D Sizing; `SSIM`, `LPIPS`, `FID` cho Try-On 2D) so sánh trước và sau khi tự train.

---

## 3. Hai bài toán tự train trọng tâm

### Bài toán 1: Tự train mạng hiệu chỉnh số đo 3D (`Anthropometric Calibration Network`) — **Ưu tiên số 1, train ngay trên Laptop Intel (1–3 phút)**
- **Vấn đề khoa học:** SMPL-X gốc (Max Planck Institute, Đức) học chủ yếu trên bộ dữ liệu Âu–Mỹ (`CAESAR`) mặc đồ bó → lệch phân bố (*Domain Shift*, đặc biệt vòng ngực/vai) khi đo người Việt Nam mặc áo thường ngày.
- **Dữ liệu không lộ mặt:**
  - Nền: Bộ dữ liệu nhân trắc học công khai **ANSUR II** (~6.068 mẫu) + dữ liệu mô phỏng từ lưới SMPL-X.
  - Miền mục tiêu (Target Domain): Đo thước dây 30–50 sinh viên Việt Nam, chạy ảnh qua SMPLer-X chỉ trích xuất `betas` (10 số) + 13 số đo thô lưu vào `.csv`, **xóa sạch ảnh ngay lập tức**.
- **Mô hình tự train:** PyTorch Residual MLP / XGBoost / LightGBM.
  - Input: `betas[10]` + `height_cm` + `weight_kg` + `gender` + 13 số đo thô 3D.
  - Output: 13 số đo chuẩn ISO 8559-1 đã hiệu chỉnh.
  - Mở rộng: Tự train mô hình phân loại ML dự đoán `Fit Score %` gợi ý size (thay cho luật `if/else` cứng).
- **Bảng Ablation Study mục tiêu:**
  - SMPLer-X gốc → SMPLer-X + Bio-Penalty → SMPLer-X + Calibration Network tự train (chứng minh giảm MAE rõ rệt).

### Bài toán 2: Thử đồ Webcam & Ảnh 2D tự chủ — **3 hướng triển khai**
- **Hướng 2A (Webcam 30 FPS tự code trên Laptop Intel — 0đ):** Dùng **MediaPipe Pose (33 khớp xương)** + tự code thuật toán biến dạng áo (**Thin-Plate Spline / Mesh Skinning**) bám theo vai, ngực, tay theo thời gian thực.
- **Hướng 2B (Tự Fine-tune LoRA Try-On 2D trên GPU Free):** Tải mã nguồn mở **FASHN VTON v1.5** *(Apache-2.0, thương mại an toàn, đẹp hơn CatVTON)* hoặc **CatVTON / IDM-VTON**, tự train nhánh **LoRA** trên tập **VITON-HD** + 30–50 mẫu trang phục Việt Nam (áo dài / streetwear local brand), lưu trọng số `.safetensors` riêng, đánh giá `SSIM / LPIPS / FID`.
- **Hướng 2C (Kiến trúc lai Hybrid 2A + 2B — Khuyên dùng cho NCKH):** Đứng trước webcam dùng **2A (30 FPS)** để ướm nhanh → bấm **"Thử siêu thực HD"** chụp 1 khung hình đẩy qua **2B (LoRA tự fine-tune)** xuất ảnh siêu thực sau ~10s. Giải quyết bài toán đánh đổi giữa tốc độ thời gian thực và chi phí GPU.

---

## 4. Nền tảng Server GPU Free & Thuê rẻ để Train / Test kín
1. **Kaggle Notebooks (`kaggle.com`) — Khuyên dùng số 1 (Free):** 30 giờ GPU/tuần, có **2× NVIDIA T4 (30 GB VRAM)** hoặc P100 (16 GB VRAM), gắn thẳng dataset VITON-HD.
2. **Google Colab Free:** NVIDIA T4 (15 GB VRAM), tiện chạy tunnel Cloudflare nối về `localhost`.
3. **Lightning AI Studio (`lightning.ai`):** ~22 giờ GPU free/tháng (T4/L4), giao diện giống VS Code + Terminal Linux.
4. **RunPod (`runpod.io`) / Vast.ai (`vast.ai`):** Thuê RTX 3090/4090 (24 GB VRAM) chỉ ~$0.15–$0.35/giờ (~4.000–9.000đ/giờ), dùng xong bấm Stop không tốn tiền.
5. **API thương mại để test nhanh (nếu cần đối chứng):**
   - Live Webcam giống video: **Decart API (`lucy-vton-3.6`)** tại `platform.decart.ai` (có free credit, sau đó ~$0.02/giây).
   - Ảnh 2D siêu nét: **FASHN AI v1.6** (`fashn.ai` / `fal.ai`, 10 lượt free, sau đó ~$0.075/ảnh).
- **Lưu ý Azure:** Azure Student/Free không có GPU để chạy Try-On Diffusion, không cần tốn công tạo Azure chỉ để test Try-On.

---

## 5. Tài liệu Word & Báo cáo Kỹ thuật đi kèm
- File Word lộ trình NCKH: `D:\fitvision-3d\TAI_LIEU_NCKH_AI\Lo_Trinh_Tu_Train_AI_Va_Thu_Do_NCKH_FitVision3D.docx`
- File Báo cáo Kỹ thuật `ver2` đầy đủ (train gì / làm gì / chức năng / ưu nhược / lộ trình v4): `D:\fitvision-3d\docs\VER2_CHANGELOG_AND_AI_REPORT.md`

---

## 6. Bộ nhớ Bền Vững cho Phiên Mới (Trạng thái `ver2` & Lộ trình `v4`)
- **Quy tắc Git bắt buộc:** Mọi thay đổi `ver2` **CHỈ push lên remote `ver2`** (`https://github.com/le-van-thang/C1SE.12-FitVision3D_ver2.git`, nhánh `develop`) để Vercel (`https://c1-se-12-fit-vision3-d-ver2.vercel.app`) tự deploy. **TUYỆT ĐỐI KHÔNG push lên `origin`** (`C1SE12-FitVision3D/C1SE.12-FitVision3D`).
- **Đã hoàn thành trên `ver2/develop`:**
  1. **AnthCalibNet v3** (`anth_calib_net_vn.pt`, ~78 KB, 16.6K params, Dual-Head: Head A có H/W MAE `1.284 cm`, Head B chỉ ảnh MAE `3.202 cm`, trên 15 người Việt thật + ANSUR II).
  2. **Kaggle GPU T4 x2 Worker** (`services/ai-worker/kaggle_fitvision3d_worker.ipynb`, `setup_kaggle.sh`, `CUDA_VISIBLE_DEVICES=0,1`, 30 giờ GPU/tuần miễn phí, `Persistence: Files only`).
  3. **Bảng Size chuẩn đa hệ Nam/Nữ** (`shared/size-charts.json`, TCVN 5782:2009 + ISO 8559-2 + EN 13402 + ASTM D6240/D5585, tách riêng Nam/Nữ `XS`–`XXL`).
  4. **Chụp 2 góc (Chính diện A-Pose + Nghiêng 90° khép tay dọc thân)** trong `ZeroStorageCameraModal.tsx`, `PhotoUploadCapture.tsx`, `side_view_calibrator.py`.
  5. **Phòng Thử Đồ 3 Giai Đoạn (0đ):** 12 mẫu đồ thật tách Nam/Nữ (`studioCatalog.ts`) + Dán Link Shopee/Ảnh đồ (`ImportGarmentPanel.tsx`) + Gương Live AR 30 FPS MediaPipe (`LiveArTryOnStage.tsx`) + Try-On 2D HD trên Kaggle GPU (`kaggle_tryon_engine.py`).
  6. **Đã vá sạch 5 lỗi P0 từ Code Review (`1ba14c8`):** `BGR→RGB` ở `run_measurement.py`, đọc đúng `chieu_cao` + giảm chấn chống double-counting ở `side_view_calibrator.py`, sửa path `shared/size-charts.json` + đọc `vong_hong` ở `garment_sizing.py`, chặn lệch Train–Serve khi nhập thiếu 1 trong 2 H/W ở `vn_calibrator.py`, bọc `run_in_threadpool` + `_GPU_INFERENCE_LOCK` + giới hạn 25 MB ở `app.py`.
- **Kế hoạch triển khai bản `v4` (cho phiên sau tiếp nối ngay không bị quên):**
  1. Pre-train bằng **cột số đo chu vi thật của ANSUR II** (`chestcircumference`, `waistcircumference`, `buttockcircumference`...) + tập mở **Amazon BodyM** (2.505 người thật, 8.978 ảnh Thẳng + Nghiêng, 14 số đo thước dây).
  2. Nếu bổ sung thêm tình nguyện viên Việt Nam: ưu tiên đo nhanh **3 vòng chính (`Ngực – Eo – Hông`) + Cao/Nặng** (~1 phút/người, mục tiêu tổng 45–60 người cân bằng Nam/Nữ), làm sạch 2 điểm outlier cổ chân (`P04`, `P14`).
  3. Tách **20% External Test Set độc lập**, thêm đầy đủ **Baseline Ridge Regression thuần** & **Non-Vision (chỉ H/W/Gender)** vào `ablation_summary.csv`, xuất đồng bộ 100% CSV + biểu đồ từ 1 script tất định.
