#!/bin/bash
# ==============================================================================
# Script cài đặt môi trường tự động cho Kaggle Notebook (GPU T4 x2 / P100)
# Tạo Python 3.10 cô lập tại /opt/py310 (dùng conda sẵn có trên Kaggle),
# cài PyTorch 2.0.0+cu118, MMCV-Full 1.7.1, NumPy 1.23.5, FastAPI & Uvicorn.
# ==============================================================================

set -e

echo "=== [1/5] Tạo môi trường Python 3.10 cô lập tại /opt/py310 ==="

VENV_DIR="/opt/py310"

if [ ! -f "$VENV_DIR/bin/python" ]; then
    if command -v conda >/dev/null 2>&1; then
        echo ">> Phát hiện Conda trên Kaggle -> tạo môi trường Python 3.10 siêu nhanh..."
        conda create -y -q -p "$VENV_DIR" python=3.10 pip
    else
        echo ">> Không thấy Conda -> cài Python 3.10 qua apt-get..."
        apt-get update -qq
        apt-get install -y -qq software-properties-common build-essential ninja-build
        add-apt-repository -y ppa:deadsnakes/ppa 2>/dev/null || true
        apt-get update -qq
        apt-get install -y -qq python3.10 python3.10-dev python3.10-distutils python3.10-venv
        python3.10 -m venv --without-pip "$VENV_DIR"
        curl -sS https://bootstrap.pypa.io/get-pip.py | "$VENV_DIR/bin/python" - "pip<24.1" "setuptools==65.5.1" "wheel"
    fi
fi

PY_CMD="$VENV_DIR/bin/python"
PIP_CMD="$VENV_DIR/bin/python -m pip"

echo "Phiên bản Python kích hoạt: $($PY_CMD --version)"
nvidia-smi || echo "Cảnh báo: Không tìm thấy GPU, hệ thống sẽ cố chạy ở chế độ CPU."

echo ">> Khóa pip<24.1, setuptools==65.5.1, wheel..."
$PIP_CMD install -q "pip<24.1" "setuptools==65.5.1" "wheel"

echo ">> Cài đặt PyTorch 2.0.0+cu118 và NumPy 1.23.5..."
$PIP_CMD install -q \
    torch==2.0.0+cu118 \
    torchvision==0.15.1+cu118 \
    --extra-index-url https://download.pytorch.org/whl/cu118

$PIP_CMD install -q "numpy==1.23.5" "setuptools==65.5.1" "cython<3.0.0"

echo "=== [2/5] Cài đặt thư viện 3D, nhân trắc học & FastAPI ==="
$PIP_CMD install -q \
    smplx==0.1.28 \
    yacs \
    tensorboardx \
    filterpy \
    chumpy \
    trimesh \
    pyrender \
    json_tricks \
    torchgeometry \
    einops \
    boto3 \
    plyfile \
    timm==0.6.13 \
    pyglet \
    yapf==0.40.1 \
    loguru \
    scipy==1.10.1 \
    scikit-image \
    scikit-learn \
    opencv-python==4.8.0.76 \
    pyyaml \
    tqdm \
    matplotlib \
    matplotlib-inline \
    easydict \
    pycocotools \
    joblib \
    numba \
    fastapi \
    uvicorn \
    python-multipart \
    pydantic \
    gradio_client \
    diffusers==0.27.2 \
    transformers==4.39.3 \
    accelerate==0.28.0

echo "=== [3/5] Cài đặt MMCV-Full 1.7.1 ==="
$PIP_CMD install -q https://github.com/camenduru/wheels/releases/download/colab/mmcv_full-1.7.1-cp310-cp310-linux_x86_64.whl

# Đảm bảo libcudart.so.12 có trong đường dẫn hệ thống nếu Kaggle dùng CUDA 12
CUDART_FILE=$(find /usr/local /opt/conda -name "libcudart.so.12*" 2>/dev/null | head -n 1)
if [ -n "$CUDART_FILE" ]; then
    ln -sf "$CUDART_FILE" /usr/lib/x86_64-linux-gnu/libcudart.so.12 2>/dev/null || true
    ln -sf "$CUDART_FILE" /usr/local/lib/libcudart.so.12 2>/dev/null || true
    ldconfig 2>/dev/null || true
fi

CURRENT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" >/dev/null 2>&1 && pwd )"

echo "=== [4/5] Biên dịch module MMPose & Transformer Utils ==="
cd "$CURRENT_DIR/main/transformer_utils"
$PIP_CMD install -v -e . --no-build-isolation -q
cd "$CURRENT_DIR"

echo "=== [5/5] Biên dịch module đo đạc 3D Mesh-Mesh Intersection ==="
cd "$CURRENT_DIR/data/SHAPY/mesh-mesh-intersection"
$PIP_CMD install -v -e . --no-build-isolation -q
cd "$CURRENT_DIR"

# Khóa cứng lại numpy==1.23.5 sau khi cài các gói phụ thuộc
$PIP_CMD install -q "numpy==1.23.5"

echo "=============================================================================="
echo ">>> HOÀN TẤT CÀI ĐẶT MÔI TRƯỜNG KAGGLE GPU CHO FITVISION 3D! <<<"
echo "=============================================================================="
