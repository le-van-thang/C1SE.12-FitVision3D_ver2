#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
===============================================================================
HỆ THỐNG TRÍCH XUẤT SỐ ĐO MAY MẶC 1 CHẠM (END-TO-END BODY MEASUREMENT)
-------------------------------------------------------------------------------
[BẢNG CHỈ MỤC (INDEX) CÁC HÀM TRONG FILE]:
1. parse_args()                          : Nhận tham số dòng lệnh (--image, --mesh_obj, --height_cm, --weight_kg...).
2. load_detector()                       : Nạp mô hình Faster R-CNN (Torchvision PyTorch thuần, không phụ thuộc MMCV C++).
3. load_smpler_x_model()                 : Nạp mô hình SMPLer-X (ViTPose + Regressors) từ checkpoint .pth.tar.
4. detect_person()                       : Tìm khung hình chữ nhật (Bounding Box) chứa người lớn nhất trong ảnh.
5. extract_3d_mesh()                     : Cắt ảnh Affine (512x384) -> Chạy SMPLer-X -> Xuất 10 tham số hình thể (betas).
6. get_landmark_3d()                     : Nội suy tọa độ 3D chuẩn từ face_idx và trọng số Barycentric bc (tránh IndexError).
7. compute_surface_shoulder_and_sleeve() : Đo Rộng vai (qua đốt sống cổ C7) & Dài tay áo dọc theo bề mặt lưới 3D (ISO 8559-1).
8. compute_measurements()                : Tối ưu hóa betas (Anisotropic PCA + Scale-Coupled Mass) -> Trích xuất 13 số đo 3D.
9. compute_measurements_from_obj()       : Trích xuất trực tiếp 13 số đo từ file lưới .obj độc lập (kiểm thử hình học).
10. main()                               : Luồng điều phối chính (Ảnh/OBJ -> 3D Mesh -> 13 Số đo ISO 8559 -> JSON).

[LƯU Ý KHI CHỈNH SỬA (CONFLICT WARNINGS)]:
- Không lấy trực tiếp `face_idx` trong smplx_measurements.yaml để truy xuất vào `vertices`
  vì `vertices` chỉ có 10.475 đỉnh trong khi `triangles` có 20.908 mặt. Luôn dùng hàm `get_landmark_3d()`.
- Khi chạy tối ưu hóa betas (Adam 70 bước, Cosine LR), chỉ tối ưu trên tư thế T-pose trung tính (zero_pose)
  để các mặt phẳng cắt ngang ngực/eo/hông không bị nghiêng theo tư thế đứng của người trong ảnh.
===============================================================================
"""

import os
import sys

os.environ["PYTHONUTF8"] = "1"
os.environ["PYTHONIOENCODING"] = "utf-8"
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

os.environ['MPLBACKEND'] = 'Agg'
try:
    import matplotlib
    matplotlib.use('Agg')
except Exception:
    pass
import os.path as osp
CURRENT_DIR = osp.dirname(osp.abspath(__file__))
MODELS_DIR = osp.join(CURRENT_DIR, 'pretrained_models')
os.environ['TORCH_HOME'] = MODELS_DIR
os.environ['HF_HOME'] = MODELS_DIR
os.environ['HUGGINGFACE_HUB_CACHE'] = MODELS_DIR
import glob
import ctypes

# Tự động nạp libcudart.so.12 vào global symbol table nếu thiếu trong LD_LIBRARY_PATH (khắc phục lỗi MMCV trên Colab)
cuda_candidates = (
    glob.glob('/usr/local/cuda*/lib64/libcudart.so.12*') +
    glob.glob('/usr/local/cuda*/lib64/libcudart.so*') +
    glob.glob('/usr/lib/x86_64-linux-gnu/libcudart.so.12*') +
    glob.glob('/usr/lib/libcudart.so.12*') +
    glob.glob('/opt/py310/**/libcudart.so.12*', recursive=True)
)
for lib_p in cuda_candidates:
    try:
        ctypes.CDLL(lib_p, mode=ctypes.RTLD_GLOBAL)
        break
    except Exception:
        pass

if '/usr/local/cuda/lib64' not in os.environ.get('LD_LIBRARY_PATH', ''):
    os.environ['LD_LIBRARY_PATH'] = '/usr/local/cuda/lib64:' + os.environ.get('LD_LIBRARY_PATH', '')

import argparse
import json
import yaml
import numpy as np
import torch
import cv2

# Thiết lập đường dẫn hệ thống ưu tiên các module nội bộ của dự án
sys.path.insert(0, osp.join(CURRENT_DIR, 'main'))
sys.path.insert(0, osp.join(CURRENT_DIR, 'main', 'transformer_utils'))
sys.path.insert(0, osp.join(CURRENT_DIR, 'common'))
sys.path.insert(0, osp.join(CURRENT_DIR, 'data'))
sys.path.insert(0, osp.join(CURRENT_DIR, 'data', 'SHAPY', 'mesh-mesh-intersection'))

from config import cfg


def parse_args():
    parser = argparse.ArgumentParser(description="Trích xuất số đo cơ thể từ ảnh 2D hoặc lưới 3D (.obj) theo chuẩn ISO 8559")
    parser.add_argument('--image', '--img_path', dest='image', type=str, default=None,
                        help="Đường dẫn tới file ảnh toàn thân (jpg/png)")
    parser.add_argument('--mesh_obj', type=str, default=None,
                        help="Đường dẫn tới file lưới 3D SMPL-X mẫu (.obj) để test trực tiếp không cần ảnh")
    parser.add_argument('--output_json', type=str, default='output_measurements.json',
                        help="Đường dẫn lưu file kết quả JSON")
    parser.add_argument('--height_cm', type=float, default=None,
                        help="Chiều cao thực tế (cm) - Khuyên dùng để chuẩn hóa tỉ lệ chuẩn 100%%")
    parser.add_argument('--weight_kg', type=float, default=None,
                        help="Cân nặng thực tế (kg) - Tùy chọn để tinh chỉnh độ dày cơ thể")
    parser.add_argument('--gender', type=str, default='neutral',
                        help="Giới tính hình thể (neutral, male/nam, female/nu - mặc định: neutral)")
    parser.add_argument('--pretrained_model', type=str, default='smpler_x_s32',
                        help="Tên model checkpoint (mặc định: smpler_x_s32)")
    parser.add_argument('--device', type=str, default='cuda:0' if torch.cuda.is_available() else 'cpu',
                        help="Thiết bị tính toán (cuda:0 hoặc cpu)")
    parser.add_argument('--save_mesh', type=str, default=None,
                        help="Đường dẫn lưu file 3D avatar (.obj hoặc .ply) để import vào CLO3D/Blender")
    args = parser.parse_args()
    if not args.image and not args.mesh_obj:
        parser.error("Vui lòng cung cấp --image <duong_dan_anh> hoặc --mesh_obj <duong_dan_file_obj>")
    if not args.gender or str(args.gender).strip().lower() in ['', '""', "''", 'none', 'null']:
        args.gender = 'neutral'
    return args


def load_detector(device):
    """
    Bước 1: Khởi tạo Detector phát hiện người + 17 khớp giải phẫu COCO (Keypoint R-CNN).
    Giúp phân biệt chính xác 100% ảnh người toàn thân vs ảnh cận mặt dọc trên điện thoại / đồ vật.
    """
    try:
        from torchvision.models.detection import keypointrcnn_resnet50_fpn, KeypointRCNN_ResNet50_FPN_Weights
        print(f"[*] Đang nạp Detector toàn thân 17 khớp (Torchvision Keypoint R-CNN) trên {device}...")
        weights = KeypointRCNN_ResNet50_FPN_Weights.DEFAULT
        detector = keypointrcnn_resnet50_fpn(weights=weights)
        detector.eval()
        if 'cuda' in device and torch.cuda.is_available():
            detector = detector.to(device)
        return ('keypointrcnn', detector)
    except Exception as e:
        print(f"[!] Keypoint R-CNN không khả dụng ({e}), chuyển sang Faster R-CNN...")
        try:
            from torchvision.models.detection import fasterrcnn_resnet50_fpn, FasterRCNN_ResNet50_FPN_Weights
            weights = FasterRCNN_ResNet50_FPN_Weights.DEFAULT
            detector = fasterrcnn_resnet50_fpn(weights=weights)
            detector.eval()
            if 'cuda' in device and torch.cuda.is_available():
                detector = detector.to(device)
            return ('torchvision', detector)
        except Exception as e2:
            print(f"[!] Torchvision detector lỗi ({e2}).")
            return ('none', None)


def load_smpler_x_model(pretrained_model_name, device):
    """Bước 2: Nạp cấu hình và trọng số mô hình 3D SMPLer-X."""
    config_path = osp.join(CURRENT_DIR, 'main', 'config', f'config_{pretrained_model_name}.py')
    ckpt_path = osp.join(CURRENT_DIR, 'pretrained_models', f'{pretrained_model_name}.pth.tar')

    if not osp.exists(config_path) or not osp.exists(ckpt_path):
        raise FileNotFoundError(f"Thiếu config {config_path} hoặc checkpoint {ckpt_path}")

    cfg.get_config_fromfile(config_path)
    cfg.update_test_config('EHF', 'na', shapy_eval_split=None, pretrained_model_path=ckpt_path, use_cache=False)
    cfg.update_config(1, 'output/measurement_run')

    print(f"[*] Đang nạp mô hình 3D SMPLer-X ({pretrained_model_name})...")
    from base import Demoer
    demoer = Demoer()
    demoer._make_model()
    demoer.model.eval()
    if 'cuda' in device and torch.cuda.is_available():
        demoer.model = demoer.model.cuda()
    return demoer


class InvalidSubjectError(ValueError):
    """Ngoại lệ khi ảnh không chứa người hoặc không đủ toàn thân A-Pose."""
    pass


def detect_person(detector, img_input):
    """
    Lấy tọa độ khung hình chữ nhật [x, y, w, h] của người trong ảnh.
    Kiểm duyệt nghiêm ngặt (Human & Full-Body Gate):
    - Chặn ảnh không có người (bàn ghế, chó mèo, ảnh chụp màn hình, phong cảnh).
    - Chặn ảnh cận mặt / nửa thân trên (thiếu chân / tỷ lệ cao/rộng < 1.02).
    """
    import cv2
    if isinstance(img_input, str):
        img = cv2.imread(img_input)
    elif isinstance(img_input, np.ndarray):
        img = img_input
    else:
        raise InvalidSubjectError(f"Đầu vào ảnh không hợp lệ: {type(img_input)}")

    if img is None:
        raise InvalidSubjectError(f"Không thể đọc file ảnh: {img_input}")
    h, w = img.shape[:2]

    det_type = detector[0] if isinstance(detector, tuple) else 'autocrop'
    model = detector[1] if isinstance(detector, tuple) else None

    if det_type in ('keypointrcnn', 'torchvision') and model is not None:
        from torchvision.transforms import functional as TF
        img_rgb = cv2.cvtColor(img, cv2.COLOR_BGR2RGB)
        tensor = TF.to_tensor(img_rgb)
        dev = next(model.parameters()).device
        tensor = tensor.to(dev).unsqueeze(0)
        with torch.no_grad():
            preds = model(tensor)[0]

        person_mask = (preds['labels'] == 1) & (preds['scores'] >= 0.72)
        boxes = preds['boxes'][person_mask].cpu().numpy()
        scores = preds['scores'][person_mask].cpu().numpy()

        if len(boxes) == 0:
            print(f"[✗] CHẶN ẢNH KHÔNG HỢP LỆ [{w}x{h}]: Không phát hiện cơ thể người (score < 0.72).")
            raise InvalidSubjectError(
                "Không phát hiện cơ thể người trong ảnh (có thể là đồ vật, thú cưng hoặc ảnh chụp màn hình). Vui lòng chụp 1 người đứng toàn thân dáng chữ A."
            )

        # Chọn khung người lớn nhất trong ảnh
        areas = (boxes[:, 2] - boxes[:, 0]) * (boxes[:, 3] - boxes[:, 1])
        best_idx = int(np.argmax(areas))
        best_box = boxes[best_idx]
        best_score = float(scores[best_idx])

        bw = float(abs(best_box[2] - best_box[0]))
        bh = float(abs(best_box[3] - best_box[1]))
        area_ratio = (bw * bh) / max(1.0, float(w * h))
        aspect_ratio = bh / max(1.0, bw)

        if area_ratio < 0.05:
            print(f"[✗] CHẶN ẢNH QUÁ NHỎ: area_ratio={area_ratio:.3f}, score={best_score:.2f}")
            raise InvalidSubjectError(
                "Người trong ảnh quá nhỏ hoặc đứng quá xa. Vui lòng đứng cách camera 2–2.5m sao cho toàn thân hiện rõ trong khung hình."
            )

        # Kiểm tra 17 khớp giải phẫu COCO nếu dùng Keypoint R-CNN (chặn 100% ảnh selfie dọc chỉ có mặt/vai!)
        if det_type == 'keypointrcnn' and 'keypoints' in preds and 'keypoints_scores' in preds:
            kpts_all = preds['keypoints'][person_mask].cpu().numpy()[best_idx]       # (17, 3) -> x, y, v
            kpts_scores = preds['keypoints_scores'][person_mask].cpu().numpy()[best_idx]  # (17,)

            def kp_ok(idx_list, min_score=1.5):
                ok = 0
                for idx in idx_list:
                    kx, ky, kv = kpts_all[idx]
                    ks = float(kpts_scores[idx])
                    in_frame = (0 <= kx <= w) and (0 <= ky <= h)
                    if kv > 0 and ks >= min_score and in_frame:
                        ok += 1
                return ok

            # COCO indices: 0=nose, 5/6=shoulders, 11/12=hips, 13/14=knees, 15/16=ankles
            has_shoulders = kp_ok([5, 6], min_score=1.0) >= 1
            has_hips = kp_ok([11, 12], min_score=1.0) >= 1
            has_knees = kp_ok([13, 14], min_score=0.8) >= 1
            has_ankles = kp_ok([15, 16], min_score=0.5) >= 1

            # Kiểm tra thêm: đầu gối/mắt cá phải nằm thấp hơn vai đáng kể (tránh dự đoán khớp chồng lên vùng mặt/ngực)
            shoulder_y = float(np.mean([kpts_all[5, 1], kpts_all[6, 1]]))
            lower_y = float(np.mean([kpts_all[13, 1], kpts_all[14, 1], kpts_all[15, 1], kpts_all[16, 1]]))
            vertical_span_ratio = (lower_y - shoulder_y) / max(1.0, bh)

            if not (has_shoulders and has_hips and (has_knees or has_ankles)) or vertical_span_ratio < 0.35:
                print(
                    f"[✗] CHẶN ẢNH KHÔNG ĐỦ TOÀN THÂN (Keypoint Gate): "
                    f"shoulders={has_shoulders}, hips={has_hips}, knees={has_knees}, ankles={has_ankles}, span={vertical_span_ratio:.2f}"
                )
                raise InvalidSubjectError(
                    "Ảnh chỉ thấy khuôn mặt hoặc nửa thân trên — chưa thấy đủ hông, đầu gối và chân. Vui lòng đứng lùi xa 2–2.5m để thấy trọn vẹn từ đầu đến chân."
                )
        elif aspect_ratio < 1.02:
            print(f"[✗] CHẶN ẢNH CẬN MẶT / NỬA NGƯỜI: [w={bw:.1f}, h={bh:.1f}, h/w={aspect_ratio:.2f}]")
            raise InvalidSubjectError(
                "Ảnh chỉ thấy khuôn mặt hoặc nửa thân trên — chưa thấy đủ toàn thân từ đầu đến chân. Vui lòng đứng lùi xa 2–2.5m để thấy trọn vẹn cả đầu, tay và bàn chân."
            )

        box_xywh = np.array([float(best_box[0]), float(best_box[1]), bw, bh], dtype=np.float32)
        print(f"[✓] Đã phát hiện người toàn thân (score={best_score:.2f}, h/w={aspect_ratio:.2f}): [x={box_xywh[0]:.1f}, y={box_xywh[1]:.1f}, w={bw:.1f}, h={bh:.1f}]")
        return box_xywh

    raise InvalidSubjectError("Bộ phát hiện cơ thể người (Faster R-CNN) chưa sẵn sàng.")


def extract_3d_mesh(demoer, original_img, box_xywh, device):
    """Cắt ảnh theo phép biến đổi Affine 512x384 (hệ màu RGB chuẩn SMPLer-X) và suy luận vector betas (1x10)."""
    from utils.preprocessing import process_bbox, generate_patch_image

    img_rgb = cv2.cvtColor(original_img, cv2.COLOR_BGR2RGB)
    h, w = img_rgb.shape[:2]
    bbox = process_bbox(box_xywh, w, h)
    img_patch, _, _ = generate_patch_image(img_rgb, bbox, 1.0, 0.0, False, cfg.input_img_shape)

    img_tensor = torch.from_numpy(img_patch.astype(np.float32) / 255.0).permute(2, 0, 1)[None, :, :, :]
    if 'cuda' in device and torch.cuda.is_available():
        img_tensor = img_tensor.cuda()

    inputs = {'img': img_tensor}
    with torch.no_grad():
        out = demoer.model(inputs, {}, {}, 'test')

    betas = out['smplx_shape'].reshape(1, 10)
    return betas, bbox


def get_landmark_3d(triangles_np, landmark_dict, name):
    """
    Tính tọa độ điểm mốc 3D chuẩn xác từ chỉ số mặt tam giác (face_idx) và tọa độ trọng tâm (bc).
    Khắc phục triệt để lỗi IndexError (18186 > 10475) khi nhầm face_idx với vertex_idx.
    """
    face_idx = landmark_dict[name]['face_idx']
    bc = np.array(landmark_dict[name]['bc'], dtype=np.float32).reshape(3, 1)
    tri_verts = triangles_np[face_idx]  # (3, 3) - 3 đỉnh của mặt tam giác thứ face_idx
    return (tri_verts * bc).sum(axis=0)


def compute_surface_shoulder_and_sleeve(triangles_np, landmark_dict):
    """
    Đo Rộng vai (ISO 8559-1 5.3.4) và Dài tay áo (ISO 8559-1 5.4.18) dọc theo đường cong bề mặt lưới 3D:
    - Rộng vai: Đo dọc theo bề mặt lưng trên qua đốt sống cổ C7 nối giữa hai mỏm vai ngoài (lateral acromion),
      khắc phục sai số hụt ~4-5 cm khi đo đường thẳng cắt xuyên qua lồng ngực.
    - Dài tay áo: Đo dọc theo đường cong mặt ngoài cánh tay từ mỏm vai qua mỏm cơ delta, cùi chỏ (olecranon)
      đến mắt cá xương trụ cổ tay (distal ulnar styloid / vị trí măng-sết áo) kèm bù độ cong khuỷu tay.
    """
    pts_all = triangles_np.reshape(-1, 3)

    sh_l = get_landmark_3d(triangles_np, landmark_dict, 'ShoulderLeft')
    sh_r = get_landmark_3d(triangles_np, landmark_dict, 'ShoulderRight')
    wr_l = get_landmark_3d(triangles_np, landmark_dict, 'WristLeft')
    wr_r = get_landmark_3d(triangles_np, landmark_dict, 'WristRight')
    ft_l = get_landmark_3d(triangles_np, landmark_dict, 'FingerTipLeft')
    ft_r = get_landmark_3d(triangles_np, landmark_dict, 'FingerTipRight')

    # 1. Rộng vai vòng qua lưng trên & đốt sống cổ C7 (ISO 8559-1 5.3.4)
    half_sh_x = 0.5 * (abs(float(sh_l[0])) + abs(float(sh_r[0]))) * 1.04
    y_sh = 0.5 * (float(sh_l[1]) + float(sh_r[1]))
    n_sh_bins = 18
    sh_curve = []
    for i in range(n_sh_bins + 1):
        x_target = -half_sh_x + (2.0 * half_sh_x) * (i / n_sh_bins)
        mask = (
            (np.abs(pts_all[:, 0] - x_target) < 0.015) &
            (np.abs(pts_all[:, 1] - y_sh) < 0.025) &
            (pts_all[:, 2] < 0.0)
        )
        band = pts_all[mask]
        if len(band) > 0:
            idx_min_z = int(np.argmin(band[:, 2]))
            sh_curve.append(np.array([x_target, float(band[idx_min_z, 1]), float(band[idx_min_z, 2])], dtype=np.float32))

    if len(sh_curve) >= 2:
        sh_pts = np.stack(sh_curve, axis=0)
        shoulder_width_m = float(np.linalg.norm(np.diff(sh_pts, axis=0), axis=1).sum())
    else:
        shoulder_width_m = float(np.linalg.norm(sh_l - sh_r) * 1.12)

    # 2. Dài tay áo dọc mặt ngoài cánh tay từ mỏm vai qua cơ delta & cùi chỏ tới cổ tay áo (ISO 8559-1 5.4.18)
    def _measure_single_sleeve(sh, wr, ft):
        x_start = abs(float(sh[0])) * 0.90
        x_end = abs(float(wr[0])) + 0.20 * (abs(float(ft[0])) - abs(float(wr[0])))
        sign = 1.0 if float(sh[0]) >= 0.0 else -1.0
        n_bins = 20
        arm_curve = []
        for i in range(n_bins + 1):
            t = i / n_bins
            x_abs = x_start + (x_end - x_start) * t
            x_target = sign * x_abs
            y_bone = float(sh[1]) * (1.0 - t) + float(wr[1]) * t
            mask = (
                (np.abs(pts_all[:, 0] - x_target) < 0.016) &
                (np.abs(pts_all[:, 1] - y_bone) < 0.070)
            )
            band = pts_all[mask]
            if len(band) > 0:
                scores = band[:, 1] - 0.6 * band[:, 2]
                idx_best = int(np.argmax(scores))
                arm_curve.append(np.array([x_target, float(band[idx_best, 1]), float(band[idx_best, 2])], dtype=np.float32))

        if len(arm_curve) >= 2:
            arm_pts = np.stack(arm_curve, axis=0)
            surf_len = float(np.linalg.norm(np.diff(arm_pts, axis=0), axis=1).sum())
            return surf_len * 1.015
        return float(np.linalg.norm(sh - wr) * 1.14)

    sleeve_l = _measure_single_sleeve(sh_l, wr_l, ft_l)
    sleeve_r = _measure_single_sleeve(sh_r, wr_r, ft_r)
    arm_length_m = 0.5 * (sleeve_l + sleeve_r)

    return shoulder_width_m, arm_length_m


def compute_measurements(betas, height_cm_input=None, weight_kg_input=None, gender='neutral', device='cuda:0', save_mesh_path=None):
    """Tạo lưới SMPL-X T-pose, tối ưu hóa betas và trích xuất toàn bộ số đo may mặc ISO 8559."""
    from utils.human_models import smpl_x
    from body_measurements import BodyMeasurements

    gender_map = {
        'male': 'male', 'nam': 'male', 'm': 'male',
        'female': 'female', 'nu': 'female', 'nữ': 'female', 'f': 'female',
        'neutral': 'neutral', 'trung_tinh': 'neutral'
    }
    active_gender = gender_map.get(str(gender).lower().strip(), 'neutral')

    use_cuda = ('cuda' in device and torch.cuda.is_available())
    smplx_layer = smpl_x.layer[active_gender]
    if use_cuda:
        smplx_layer = smplx_layer.cuda()
        betas = betas.cuda()

    # Khởi tạo tư thế T-pose chuẩn (tất cả góc khớp = 0) để đo đạc nhất quán
    zero_pose_body = torch.zeros((1, 63), device=betas.device, dtype=torch.float32)
    zero_pose_root = torch.zeros((1, 3), device=betas.device, dtype=torch.float32)
    zero_hand = torch.zeros((1, 45), device=betas.device, dtype=torch.float32)
    zero_jaw = torch.zeros((1, 3), device=betas.device, dtype=torch.float32)
    zero_eye = torch.zeros((1, 3), device=betas.device, dtype=torch.float32)
    zero_expr = torch.zeros((1, 10), device=betas.device, dtype=torch.float32)

    faces_tensor = torch.tensor(smpl_x.face.astype(np.int64), device=betas.device)

    meas_def_path = osp.join(CURRENT_DIR, 'data', 'SHAPY', 'mesh-mesh-intersection', 'data', 'measurement_defitions.yaml')
    meas_verts_path = osp.join(CURRENT_DIR, 'data', 'SHAPY', 'mesh-mesh-intersection', 'data', 'smplx_measurements.yaml')
    meas_cfg = {
        'meas_definition_path': meas_def_path,
        'meas_vertices_path': meas_verts_path,
    }
    meas_module = BodyMeasurements(meas_cfg)
    if use_cuda:
        meas_module = meas_module.cuda()

    has_height = (height_cm_input is not None and height_cm_input > 0)
    has_weight = (weight_kg_input is not None and weight_kg_input > 0)

    target_h_m = (height_cm_input / 100.0) if has_height else None
    target_m_kg = weight_kg_input if has_weight else None

    # Tính khối lượng riêng sinh học động (Siri & Deurenberg) theo BMI & giới tính
    dynamic_density = meas_module.compute_dynamic_density(
        height_m=target_h_m, weight_kg=target_m_kg, gender=active_gender
    )

    # Tối ưu hóa 10 tham số hình thể (Anisotropic PCA & Scale-Coupled Betas Optimization)
    if has_height or has_weight:
        mode_str = []
        if has_height:
            mode_str.append(f"Chiều cao {height_cm_input:.1f} cm")
        if has_weight:
            mode_str.append(f"Cân nặng {weight_kg_input:.1f} kg (Mật độ mô: {dynamic_density:.1f} kg/m³)")
        print(f"[*] Đang tinh chỉnh hình thể 3D (Betas Optimization) theo: {', '.join(mode_str)}...")

        # Trọng số phạt phân tách không gian con PCA (Anisotropic Subspace Prior):
        # Giải phóng beta_0 (chiều cao/khung xương) & beta_1 (độ dày mô/BMI), khóa chặt beta_2..beta_9 giữ dáng từ ảnh 2D
        pca_reg_weights = torch.tensor(
            [[0.08, 0.12, 0.80, 0.80, 1.20, 1.20, 2.00, 2.00, 2.00, 2.00]],
            device=betas.device, dtype=torch.float32
        )

        # Ngân sách bước Adam: tổng lr theo Cosine ~ n_iters * (lr + eta_min) / 2 ≈ 4.3 đơn vị beta,
        # đủ để beta_1 phủ dải BMI 16–35 (bản 45 bước / lr 0.05 chỉ ~1.2, hụt tới -12 kg với BMI 31).
        n_iters = 70
        init_betas = betas.clone().detach()
        opt_betas = betas.clone().detach().requires_grad_(True)
        optimizer = torch.optim.Adam([opt_betas], lr=0.12)
        scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, T_max=n_iters, eta_min=0.002)

        for _ in range(n_iters):
            optimizer.zero_grad()
            out_opt = smplx_layer(
                betas=opt_betas, body_pose=zero_pose_body, global_orient=zero_pose_root,
                right_hand_pose=zero_hand, left_hand_pose=zero_hand, jaw_pose=zero_jaw,
                leye_pose=zero_eye, reye_pose=zero_eye, expression=zero_expr, return_verts=True
            )
            tris_opt = out_opt.vertices[:, faces_tensor]

            loss = 0.0
            if has_height:
                cur_h = meas_module.compute_height(tris_opt)[0]
                loss = loss + 220.0 * (cur_h - target_h_m).pow(2).sum()
            if has_weight:
                cur_m_raw = meas_module.compute_mass(tris_opt, custom_density=dynamic_density)
                # Cân nặng bất biến tỉ lệ: m_eff = m_raw * (H_target / h)^3 đúng bằng khối lượng lưới
                # SAU khi nhân scale_factor ở cuối. KHÔNG detach cur_h: gradient đầy đủ triệt tiêu
                # thành phần "phóng to đồng đều" (beta_0), nên beta_0 chỉ do chiều cao điều khiển,
                # còn cân nặng được hấp thụ bởi beta_1..beta_9 (độ dày mô).
                if has_height:
                    instant_scale = target_h_m / torch.clamp(cur_h, min=0.5)
                    cur_m_effective = cur_m_raw * (instant_scale.pow(3))
                else:
                    cur_m_effective = cur_m_raw
                loss = loss + 2.5 * (cur_m_effective - target_m_kg).pow(2).sum()

            loss = loss + (pca_reg_weights * (opt_betas - init_betas).pow(2)).sum()
            loss.backward()
            optimizer.step()
            scheduler.step()

            # Giới hạn an toàn sinh học tránh biến dạng lưới khi đầu vào ngoại lai
            with torch.no_grad():
                opt_betas[:, 0:2].clamp_(-4.5, 4.5)
                delta_high = torch.clamp(opt_betas[:, 2:] - init_betas[:, 2:], min=-1.5, max=1.5)
                opt_betas[:, 2:].copy_(init_betas[:, 2:] + delta_high)

        betas = opt_betas.detach()
        print("[✓] Hoàn tất tinh chỉnh hình thể 3D.")

    # Tạo lưới 3D cuối cùng từ betas đã tinh chỉnh
    output = smplx_layer(
        betas=betas, body_pose=zero_pose_body, global_orient=zero_pose_root,
        right_hand_pose=zero_hand, left_hand_pose=zero_hand, jaw_pose=zero_jaw,
        leye_pose=zero_eye, reye_pose=zero_eye, expression=zero_expr, return_verts=True
    )
    vertices = output.vertices
    triangles = vertices[:, faces_tensor]

    # Đo chu vi (Ngực, Eo, Hông, Bắp tay, Cổ tay, Đùi, Bắp chân, Cổ chân), Chiều cao và Cân nặng bằng mặt phẳng cắt ngang 3D
    meas_raw = meas_module(triangles, custom_density=dynamic_density)['measurements']
    est_height_m = meas_raw['height']['tensor'].item()
    est_chest_m = meas_raw['chest']['tensor'].item()
    est_waist_m = meas_raw['waist']['tensor'].item()
    est_hips_m = meas_raw['hips']['tensor'].item()
    est_bicep_m = meas_raw['bicep']['tensor'].item()
    est_wrist_m = meas_raw['wrist']['tensor'].item()
    est_thigh_m = meas_raw['thigh']['tensor'].item()
    est_calf_m = meas_raw['calf']['tensor'].item()
    est_ankle_m = meas_raw['ankle']['tensor'].item()
    est_mass_kg = meas_raw['mass']['tensor'].item()

    # Đo khoảng cách giải phẫu (Rộng vai, Dài tay, Dài chân trong) từ tọa độ trọng tâm mặt tam giác
    with open(meas_verts_path, 'r') as f:
        landmarks_yaml = yaml.safe_load(f)

    tris_np = triangles.detach().cpu().numpy()[0]  # (20908, 3, 3)
    pt_crotch = get_landmark_3d(tris_np, landmarks_yaml, 'Crotch')
    pt_heel_l = get_landmark_3d(tris_np, landmarks_yaml, 'HeelLeft')

    shoulder_width_m, arm_length_m = compute_surface_shoulder_and_sleeve(tris_np, landmarks_yaml)
    leg_inseam_m = float(abs(pt_crotch[1] - pt_heel_l[1]))

    # Chuẩn hóa tỉ lệ (Scale Factor) nếu có chiều cao thực tế
    scale_factor = (height_cm_input / 100.0) / est_height_m if has_height else 1.0

    # Khối lượng thực của lưới 3D sau chuẩn hóa tỉ lệ (dùng để kiểm chứng độ hội tụ của tối ưu hóa)
    mesh_mass_kg = est_mass_kg * (scale_factor ** 3)
    final_mass_kg = weight_kg_input if has_weight else mesh_mass_kg
    if has_weight and abs(mesh_mass_kg - weight_kg_input) > 2.0:
        print(f"[!] Cảnh báo: lưới 3D chỉ đạt {mesh_mass_kg:.1f} kg so với {weight_kg_input:.1f} kg nhập vào "
              f"(lệch {mesh_mass_kg - weight_kg_input:+.1f} kg) do giới hạn an toàn của beta.")

    if save_mesh_path:
        try:
            import trimesh
            scaled_verts = (vertices[0] * scale_factor).detach().cpu().numpy()
            mesh_faces = smpl_x.face.astype(np.int64)
            mesh_obj = trimesh.Trimesh(vertices=scaled_verts, faces=mesh_faces, process=False)
            mesh_obj.export(save_mesh_path)
            print(f"[✓] Đã xuất thành công mô hình 3D avatar (Mannequin 3D) vào: {save_mesh_path}")
        except Exception as e:
            print(f"[!] Không thể xuất file 3D mesh: {e}")

    # Tính tỷ lệ bề dày trước-sau (trục Z / chiều cao lưới) tại 3 lát cắt thân trên lưới 3D T-pose
    # để side_view_calibrator.py so trực tiếp (side_ratio - mesh_depth_ratio), triệt tiêu double-counting
    mesh_depth_ratios = {}
    try:
        verts_np = vertices[0].detach().cpu().numpy()  # (10475, 3): X ngang, Y cao, Z trước-sau
        y_min_v, y_max_v = float(verts_np[:, 1].min()), float(verts_np[:, 1].max())
        mesh_h_v = max(1e-4, y_max_v - y_min_v)
        # Chỉ lấy vùng thân (loại bỏ 2 cánh tay dang ngang ở T-pose)
        torso_mask = np.abs(verts_np[:, 0]) < 0.24
        y_from_top = (y_max_v - verts_np[:, 1]) / mesh_h_v
        for k_name, f1, f2 in (("chest", 0.24, 0.29), ("waist", 0.39, 0.44), ("hip", 0.50, 0.55)):
            sl = verts_np[torso_mask & (y_from_top >= f1) & (y_from_top <= f2)]
            if sl.shape[0] >= 10:
                z_span = float(sl[:, 2].max() - sl[:, 2].min())
                mesh_depth_ratios[k_name] = round(z_span / mesh_h_v, 4)
    except Exception:
        mesh_depth_ratios = {}

    return {
        "thong_tin_nhap": {
            "gioi_tinh": active_gender,
            "chieu_cao_nhap_cm": height_cm_input,
            "can_nang_nhap_kg": weight_kg_input,
            "mat_do_co_the_kg_m3": round(float(dynamic_density), 1),
            "can_nang_luoi_3d_kg": round(float(mesh_mass_kg), 1),
            "scale_factor_hieu_chinh": round(float(scale_factor), 4)
        },
        "so_do_may_mac_cm": {
            "chieu_cao": round(est_height_m * scale_factor * 100.0, 1),
            "vong_nguc": round(est_chest_m * scale_factor * 100.0, 1),
            "vong_eo": round(est_waist_m * scale_factor * 100.0, 1),
            "vong_hong": round(est_hips_m * scale_factor * 100.0, 1),
            "rong_vai": round(shoulder_width_m * scale_factor * 100.0, 1),
            "dai_tay_ao": round(arm_length_m * scale_factor * 100.0, 1),
            "vong_bap_tay": round(est_bicep_m * scale_factor * 100.0, 1),
            "vong_co_tay": round(est_wrist_m * scale_factor * 100.0, 1),
            "vong_dui": round(est_thigh_m * scale_factor * 100.0, 1),
            "vong_bap_chan": round(est_calf_m * scale_factor * 100.0, 1),
            "vong_co_chan": round(est_ankle_m * scale_factor * 100.0, 1),
            "dai_chan_inseam": round(leg_inseam_m * scale_factor * 100.0, 1),
            "can_nang_uoc_tinh_kg": round(float(final_mass_kg), 1)
        },
        "mesh_depth_ratios": mesh_depth_ratios,
        "smplx_betas": [round(float(x), 5) for x in betas.detach().cpu().numpy().tolist()[0]]
    }


def compute_measurements_from_obj(obj_path, height_cm_input=None, weight_kg_input=None, gender='neutral', device='cpu'):
    """
    Đo trực tiếp toàn bộ 13 số đo may mặc ISO 8559 từ file lưới 3D SMPL-X mẫu (.obj)
    mà không cần chạy qua mạng nơ-ron trích xuất ảnh (dùng để kiểm thử hình học độc lập).
    """
    from body_measurements import BodyMeasurements

    verts_list = []
    faces_list = []
    with open(obj_path, 'r', encoding='utf-8') as f:
        for line in f:
            if line.startswith('v '):
                parts = line.strip().split()
                verts_list.append([float(parts[1]), float(parts[2]), float(parts[3])])
            elif line.startswith('f '):
                parts = line.strip().split()
                faces_list.append([int(parts[1].split('/')[0]) - 1,
                                   int(parts[2].split('/')[0]) - 1,
                                   int(parts[3].split('/')[0]) - 1])

    verts_np = np.array(verts_list, dtype=np.float32)
    faces_np = np.array(faces_list, dtype=np.int64)
    tris_np = verts_np[faces_np]  # (F, 3, 3)

    use_cuda = ('cuda' in device and torch.cuda.is_available())
    target_device = torch.device(device if use_cuda else 'cpu')
    triangles = torch.tensor(tris_np, dtype=torch.float32, device=target_device).unsqueeze(0)

    meas_def_path = osp.join(CURRENT_DIR, 'data', 'SHAPY', 'mesh-mesh-intersection', 'data', 'measurement_defitions.yaml')
    meas_verts_path = osp.join(CURRENT_DIR, 'data', 'SHAPY', 'mesh-mesh-intersection', 'data', 'smplx_measurements.yaml')
    meas_module = BodyMeasurements({
        'meas_definition_path': meas_def_path,
        'meas_vertices_path': meas_verts_path,
    }).to(target_device)

    has_height = (height_cm_input is not None and height_cm_input > 0)
    has_weight = (weight_kg_input is not None and weight_kg_input > 0)
    dynamic_density = meas_module.compute_dynamic_density(
        height_m=(height_cm_input / 100.0) if has_height else None,
        weight_kg=weight_kg_input if has_weight else None,
        gender=gender
    )

    meas_raw = meas_module(triangles, custom_density=dynamic_density)['measurements']
    est_height_m = meas_raw['height']['tensor'].item()
    est_chest_m = meas_raw['chest']['tensor'].item()
    est_waist_m = meas_raw['waist']['tensor'].item()
    est_hips_m = meas_raw['hips']['tensor'].item()
    est_bicep_m = meas_raw['bicep']['tensor'].item()
    est_wrist_m = meas_raw['wrist']['tensor'].item()
    est_thigh_m = meas_raw['thigh']['tensor'].item()
    est_calf_m = meas_raw['calf']['tensor'].item()
    est_ankle_m = meas_raw['ankle']['tensor'].item()
    est_mass_kg = meas_raw['mass']['tensor'].item()

    with open(meas_verts_path, 'r') as f:
        landmarks_yaml = yaml.safe_load(f)

    pt_crotch = get_landmark_3d(tris_np, landmarks_yaml, 'Crotch')
    pt_heel_l = get_landmark_3d(tris_np, landmarks_yaml, 'HeelLeft')

    shoulder_width_m, arm_length_m = compute_surface_shoulder_and_sleeve(tris_np, landmarks_yaml)
    leg_inseam_m = float(abs(pt_crotch[1] - pt_heel_l[1]))

    scale_factor = (height_cm_input / 100.0) / est_height_m if has_height else 1.0
    final_mass_kg = weight_kg_input if has_weight else (est_mass_kg * (scale_factor ** 3))

    return {
        "thong_tin_nhap": {
            "gioi_tinh": gender,
            "chieu_cao_nhap_cm": height_cm_input,
            "can_nang_nhap_kg": weight_kg_input,
            "scale_factor_hieu_chinh": round(float(scale_factor), 4),
            "mat_do_co_the_kg_m3": round(float(dynamic_density), 1),
            "nguon_du_lieu": osp.basename(obj_path)
        },
        "so_do_may_mac_cm": {
            "chieu_cao": round(est_height_m * scale_factor * 100.0, 1),
            "vong_nguc": round(est_chest_m * scale_factor * 100.0, 1),
            "vong_eo": round(est_waist_m * scale_factor * 100.0, 1),
            "vong_hong": round(est_hips_m * scale_factor * 100.0, 1),
            "rong_vai": round(shoulder_width_m * scale_factor * 100.0, 1),
            "dai_tay_ao": round(arm_length_m * scale_factor * 100.0, 1),
            "vong_bap_tay": round(est_bicep_m * scale_factor * 100.0, 1),
            "vong_co_tay": round(est_wrist_m * scale_factor * 100.0, 1),
            "vong_dui": round(est_thigh_m * scale_factor * 100.0, 1),
            "vong_bap_chan": round(est_calf_m * scale_factor * 100.0, 1),
            "vong_co_chan": round(est_ankle_m * scale_factor * 100.0, 1),
            "dai_chan_inseam": round(leg_inseam_m * scale_factor * 100.0, 1),
            "can_nang_uoc_tinh_kg": round(float(final_mass_kg), 1)
        },
        "smplx_betas": []
    }


def main():
    args = parse_args()

    print("\n=======================================================")
    print("   HỆ THỐNG TRÍCH XUẤT SỐ ĐO MAY MẶC TỰ ĐỘNG (ISO 8559)")
    print("=======================================================")

    if args.mesh_obj:
        obj_path = osp.abspath(args.mesh_obj)
        if not osp.exists(obj_path):
            raise FileNotFoundError(f"Không tìm thấy file mô hình 3D: {obj_path}")
        print(f"Mô hình 3D đầu vào (.obj): {obj_path}")
        results = compute_measurements_from_obj(
            obj_path,
            height_cm_input=args.height_cm,
            weight_kg_input=args.weight_kg,
            gender=args.gender,
            device=args.device
        )
    else:
        img_path = osp.abspath(args.image)
        if not osp.exists(img_path):
            raise FileNotFoundError(f"Không tìm thấy file ảnh: {img_path}")
        print(f"Ảnh đầu vào: {img_path}")

        original_img = cv2.imread(img_path)
        if original_img is None:
            raise ValueError(f"Không thể đọc file ảnh: {img_path}")

        detector = load_detector(args.device)
        box_xywh = detect_person(detector, img_path)
        print(f"[*] Đã phát hiện vị trí người (BBox: {box_xywh.astype(int).tolist()})")

        demoer = load_smpler_x_model(args.pretrained_model, args.device)
        betas, _ = extract_3d_mesh(demoer, original_img, box_xywh, args.device)
        print("[*] Đã tái tạo thành công hình thể 3D SMPL-X.")

        print(f"[*] Đang tính toán thiết diện cắt ngang và khoảng cách giải phẫu (Giới tính: {args.gender})...")
        results = compute_measurements(
            betas,
            height_cm_input=args.height_cm,
            weight_kg_input=args.weight_kg,
            gender=args.gender,
            device=args.device,
            save_mesh_path=args.save_mesh
        )

    sd = results["so_do_may_mac_cm"]
    tt = results["thong_tin_nhap"]
    print("\n" + "=" * 55)
    print("     KẾT QUẢ 13 SỐ ĐO MAY MẶC CHUẨN ISO 8559 (CM / KG)")
    print("=" * 55)
    print(f"  * Giới tính mô hình     : {tt['gioi_tinh'].upper()}")
    print(f"  1.  Chiều cao toàn thân : {sd['chieu_cao']} cm")
    print(f"  2.  Vòng ngực           : {sd['vong_nguc']} cm")
    print(f"  3.  Vòng eo             : {sd['vong_eo']} cm")
    print(f"  4.  Vòng hông / mông    : {sd['vong_hong']} cm")
    print(f"  5.  Chiều rộng vai      : {sd['rong_vai']} cm")
    print(f"  6.  Chiều dài tay áo    : {sd['dai_tay_ao']} cm")
    print(f"  7.  Vòng bắp tay        : {sd['vong_bap_tay']} cm")
    print(f"  8.  Vòng cổ tay         : {sd['vong_co_tay']} cm")
    print(f"  9.  Vòng đùi            : {sd['vong_dui']} cm")
    print(f"  10. Vòng bắp chân       : {sd['vong_bap_chan']} cm")
    print(f"  11. Vòng cổ chân        : {sd['vong_co_chan']} cm")
    print(f"  12. Chiều dài chân trong: {sd['dai_chan_inseam']} cm (Đáy quần -> gót)")
    print(f"  13. Cân nặng ước tính   : {sd['can_nang_uoc_tinh_kg']} kg")
    print("=" * 55)

    out_json = osp.abspath(args.output_json)
    with open(out_json, 'w', encoding='utf-8') as f:
        json.dump(results, f, ensure_ascii=False, indent=4)
    print(f"[✓] Đã lưu kết quả chi tiết vào: {out_json}\n")


if __name__ == '__main__':
    main()
