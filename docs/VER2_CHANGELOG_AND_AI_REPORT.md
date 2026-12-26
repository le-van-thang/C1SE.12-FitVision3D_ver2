# Báo Cáo Kỹ Thuật Chi Tiết — FitVision 3D (`ver2`)

> **Repo:** `le-van-thang/C1SE.12-FitVision3D_ver2` (nhánh `develop`)  
> **Web Demo (Vercel):** `https://c1-se-12-fit-vision3-d-ver2.vercel.app`  
> **Backend API (Render):** `https://fitvision3d-api.onrender.com`  
> **AI GPU Worker:** Kaggle Notebook (`GPU T4 x2`, miễn phí 30 giờ/tuần)

---

## 1. Bản `ver2` có train lại cái gì? (Phân tách minh bạch 100%)

Hệ thống áp dụng kiến trúc **Frozen Backbone + Domain Adaptation (Hiệu chuẩn thể trạng)** — chuẩn mực thực tế cho đề tài NCKH sinh viên:

| Thành phần | Model / Thuật toán | Có tự train không? | Chi tiết |
| :--- | :--- | :---: | :--- |
| **1. Kiểm duyệt ảnh & Phát hiện người** | `Keypoint R-CNN (ResNet50-FPN)` | Không (Pretrained COCO) | Chặn ảnh không phải người, ảnh cận mặt / thiếu chân (17 khớp COCO). |
| **2. Tái tạo lưới 3D cơ thể** | `SMPLer-X S32` (`ViTPose-Small`) + `SMPL-X` | Không (Đóng băng backbone) | Hồi quy 10 tham số hình dáng `betas` và dựng lưới 3D (10.475 đỉnh) về tư thế T-pose chuẩn. |
| **3. Tối ưu chiều cao / cân nặng** | Vòng lặp `Adam` (70 bước) + `BodyMeasurements` (SHAPY) | Không (Tối ưu hình học lúc chạy) | Ép tổng chiều cao & thể tích lưới 3D khớp với chiều cao/cân nặng người dùng nhập (kế thừa từ bản 1). |
| **4. Hiệu chuẩn thể trạng VN/Á (`AnthCalibNet v3`)** | **PyTorch Residual MLP 2 nhánh** (~16.6K tham số, `SmoothL1Loss`, `AdamW`, 3-Fold CV) | **CÓ tự train thật** (`anth_calib_net_vn.pt`) | Học phần dư $\Delta y = y_{\text{thật}} - y_{\text{SMPLer-X}}$ cho 11 số đo: **Head A** (có nhập Cao/Nặng: MAE-11 `1.284 cm`), **Head B** (chỉ dùng ảnh: MAE-11 `3.202 cm`), so với SMPLer-X gốc `6.484 cm`. |
| **5. Tinh chỉnh góc nghiêng 90°** | `OpenCV GrabCut` + heuristic giảm chấn | Không (CV cổ điển) | Đo tỷ lệ bề dày trước–sau từ ảnh nghiêng tùy chọn để tinh chỉnh thêm vòng ngực/eo/hông. |
| **6. Gương Thử Đồ Live 30 FPS** | `MediaPipe Pose Landmarker` (33 khớp) + Canvas AR | Không (Pretrained on-device) | Chạy trực tiếp trên trình duyệt điện thoại/laptop (0đ), bám vai/ngực/eo theo thời gian thực. |
| **7. Thử Đồ 2D HD** | Hugging Face ZeroGPU / Kaggle GPU Local Pose-Aligned Engine | Không | Tự động dự phòng bằng `Keypoint R-CNN 17 khớp + Seamless Blending` trên Kaggle GPU khi HF Space bận. |

---

## 2. Bản `ver2` đã làm thêm những gì so với bản 1?

1. **Hiệu chuẩn AI 3D cho thể trạng Việt Nam / Châu Á (`vn_calibrator.py`, `nckh_3d_calibration/`):**
   - Bổ sung bộ chọn vùng thể trạng: **Việt Nam / Châu Á** (chạy `AnthCalibNet v3`) vs **Quốc tế (Âu–Mỹ)** (giữ nguyên SMPLer-X gốc).
   - Chạy thực nghiệm 3-Fold Stratified CV không rò rỉ dữ liệu trên 15 tình nguyện viên người Việt đo thước dây thật + phân bố ANSUR II.
2. **Chuyển AI Worker sang Kaggle `GPU T4 x2` (`services/ai-worker/kaggle_fitvision3d_worker.ipynb`, `setup_kaggle.sh`):**
   - Miễn phí **30 giờ GPU/tuần** (chạy liên tục 9–12 tiếng/phiên, thay vì Google Colab hay ngắt giữa chừng), mở cả 2 GPU (`CUDA_VISIBLE_DEVICES=0,1`).
3. **Chuẩn hóa Bảng Size đa hệ Nam / Nữ (`shared/size-charts.json`, `garmentSizeCalculator.ts`, `garment_sizing.py`):**
   - Đồng bộ chuẩn **TCVN 5782:2009 + ISO 8559-2:2017 + EN 13402 + ASTM D6240/D5585** cho cả 4 hệ **Châu Á / US / EU / UK**.
   - Tách riêng hoàn toàn bảng **Nam** và **Nữ** (`XS` → `XXL`), thêm logic tự nâng size áo khi vòng eo/bụng lớn hơn ngưỡng thoải mái.
4. **Hỗ trợ chụp/tải 2 góc (Chính diện + Nghiêng 90° tùy chọn):**
   - Giao diện mobile rõ ràng **`1 Ảnh (Nhanh)` | `2 Ảnh (Thẳng + Nghiêng)`**, camera tự chuyển bước 2 kèm âm thanh bíp & hướng dẫn tư thế (*Chính diện dáng chữ A*, *Nghiêng 90° khép gọn 2 tay dọc thân*).
5. **Nâng cấp Phòng Thử Đồ 3 Giai Đoạn (0đ):**
   - **Giai đoạn 1:** 12 mẫu trang phục thật tách rõ **Đồ Nam (6 mẫu)** & **Đồ Nữ (6 mẫu)** + bảng size thành phẩm riêng theo giới tính & kiểu form (`Slim / Regular / Oversize`) + khung **Dán Link Shopee / Lazada / TikTok / Tải Ảnh Đồ Bất Kỳ** + **Gợi ý phối màu AI**.
   - **Giai đoạn 2:** **Gương Thử Đồ Camera Live 30 FPS** (`LiveArTryOnStage.tsx`) chạy MediaPipe Pose ngay trên trình duyệt.
   - **Giai đoạn 3:** **Thử Đồ AI HD** (`kaggle_tryon_engine.py`) hỗ trợ chụp trực tiếp từ Gương Live đẩy sang Kaggle GPU, không còn văng lỗi 503 khi Hugging Face Space quá tải.
6. **Sửa lỗi đăng nhập Google trên điện thoại (In-App Browser Guard):**
   - Tự phát hiện mở link trong Zalo/Messenger WebView (bị Google chặn OAuth) và hiện nút sao chép link 1 chạm mở sang Safari/Chrome.
7. **Vá dứt điểm 5 lỗi P0 từ bản Code Review (commit `1ba14c8`):**
   - Đổi `BGR → RGB` chuẩn trong `run_measurement.py` (`extract_3d_mesh()`).
   - Sửa key đọc `chieu_cao` (hết cứng `165.0 cm`) + giảm chấn tránh double-counting + sửa docstring trong `side_view_calibrator.py`.
   - Sửa đường dẫn `shared/size-charts.json` + đọc `vong_hong` + giới tính Nữ trong `garment_sizing.py` (pass 6/6 unit test Python).
   - Chặn lệch phân phối Train–Serve khi người dùng nhập thiếu 1 trong 2 (chỉ cao hoặc chỉ nặng) & chuẩn hóa giới tính trong `vn_calibrator.py`.
   - Đẩy suy luận PyTorch sang `run_in_threadpool` + khóa `_GPU_INFERENCE_LOCK` + giới hạn upload 25 MB + chuẩn hóa CORS trong `app.py`.

---

## 3. Các chức năng chính hiện có trên Web App

1. **Quét & Đo Nhân Trắc Học 3D (13 chỉ số chuẩn ISO 8559-1):**
   - Chụp trực tiếp không lưu máy (`0 KB Lưu Máy`), tải ảnh 1 góc hoặc 2 góc, tự làm nét ảnh, chế độ ẩn ảnh riêng tư nơi công cộng (`RAM_PROTECTED`).
   - Hỗ trợ cả **có nhập Chiều cao/Cân nặng** (chính xác nhất) lẫn **chỉ dùng ảnh** (không bắt buộc nhập).
2. **Hiển thị Mô hình 3D Tương tác (Three.js):**
   - Xoay 360°, chạm từng vùng để xem số đo chi tiết, tách rõ phom giải phẫu Nam / Nữ.
3. **Tư vấn Size Đa Hệ & Form Dáng:**
   - Tự động quy đổi 4 hệ size **Châu Á / US / EU / UK**, chọn sở thích mặc (`Ôm / Vừa / Rộng`), phân loại dáng người & cảnh báo độ vừa từng vùng (Vai / Ngực / Eo / Hông).
4. **Phòng Thử Đồ Ảo Đa Chế Độ (`3D` | `Gương Live 30 FPS` | `Ảnh thử AI HD` | `Lookbook`):**
   - Tách riêng tủ đồ **Nam / Nữ**, hỗ trợ **dán link Shopee/Lazada/TikTok hoặc tải ảnh đồ bất kỳ** để tách màu, gợi ý size + màu phối hợp tông da và mặc thử ngay.

---

## 4. Đánh giá Ưu điểm & Nhược điểm (Trung thực)

### Ưu điểm
- **Chạy thực tế hoàn chỉnh end-to-end với chi phí 0đ** (Vercel + Render + Kaggle GPU T4 x2 + MediaPipe on-device).
- **Bảo mật quyền riêng tư (Zero-Retention):** Ảnh xử lý hoàn toàn trên RAM và xóa trắng buffer ngay sau khi đo, không lưu ảnh người dùng xuống ổ cứng hay GitHub.
- **Kiến trúc AI có cơ sở toán học rõ ràng:** T-Pose canonical slicing, Scale-Coupled Mass + Anisotropic PCA Prior, và mạng hiệu chuẩn `AnthCalibNet` có đánh giá K-Fold CV không rò rỉ dữ liệu.
- **Trải nghiệm Mobile-first mượt mà:** Giao diện điện thoại rõ ràng, hỗ trợ thử đồ trực tiếp 30 FPS ngay trên Safari/Chrome mà không cần cài app.

### Nhược điểm & Hạn chế hiện tại (Cần nâng cấp ở bản `v4`)
1. **Tập dữ liệu đo thước dây người Việt thật còn nhỏ (`N = 15`, 12 Nam / 3 Nữ):** Chưa đủ cân bằng giới tính và chưa phủ dải chiều cao > 172 cm; có 2 điểm cổ chân nghi sai số đo tay (`P04`, `P14`).
2. **Pre-train ANSUR II ở `v3` chưa tận dụng hết các cột chu vi thật:** Mới dùng 4 cột `(giới tính, chiều cao, cân nặng, BMI)` để sinh dữ liệu phụ trợ (vì ANSUR II chỉ có file CSV, không có ảnh chụp để chạy qua SMPLer-X).
3. **Thiếu Baseline đối chứng tối thiểu trong bảng Ablation:** Chưa đưa thêm cột **Ridge Regression thuần** và **Non-Vision (chỉ dùng Giới tính + Cao + Nặng)** vào `ablation_summary.csv` để chứng minh mức cải thiện ròng của mô hình Vision + MLP.
4. **Module ảnh nghiêng 90° (`side_view_calibrator.py`) chưa có mô hình ML riêng:** Hiện mới dùng GrabCut + hệ số tuyến tính giảm chấn, chưa được train trên tập dữ liệu góc nghiêng chuẩn (như `Amazon BodyM`).
5. **Thư mục `nckh_3d_calibration/data/` giữ kín trên máy local:** Không đẩy lên GitHub (theo quy tắc bảo mật dữ liệu nghiên cứu), nên thành viên muốn tự chạy lại script train cần nhận file CSV qua kênh nội bộ nhóm.

---

## 5. Lộ trình nâng cấp bản `v4` (Chuẩn Hội Đồng NCKH)
1. **Dữ liệu pre-train mạnh không cần tốn công đo thêm nhiều:** Kết hợp **93 cột chu vi thật của ANSUR II (6.068 người)** + tập dữ liệu mở **Amazon BodyM (2.505 người thật có đủ ảnh Thẳng + Nghiêng + 14 số đo thước dây)**.
2. **Bổ sung nhanh dữ liệu người Việt (tối ưu thời gian):** Chỉ cần đo **3 vòng chính (Ngực – Eo – Hông) + Cao/Nặng** (~1 phút/người, mỗi thành viên trong nhóm 5 người đo 6 bạn $\rightarrow$ thêm ngay 30 người, nâng tổng lên **45 người** cân bằng Nam/Nữ).
3. **Chạy lại pipeline đánh giá v4 chuẩn học thuật:** Tách riêng **20% External Test Set độc lập** + so sánh công bằng với **Ridge thuần** và **Non-Vision Baseline** + xuất đồng bộ 100% file CSV và biểu đồ từ 1 script duy nhất.
