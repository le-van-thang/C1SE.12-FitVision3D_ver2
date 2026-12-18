// ============================================================
// CLIENT-SIDE IMAGE QUALITY & AUTO-ENHANCE PIPELINE (RAM-ONLY)
// - Laplacian Variance sharpness scoring (for Best-Frame Picker)
// - Luminance exposure check (low-light / overexposed warnings)
// - Auto-Levels / Gamma + Unsharp Mask sharpening before AI scan
// - Zero disk storage: operates strictly on ephemeral in-RAM Canvas
// ============================================================

export interface ImageQualityReport {
  sharpnessScore: number; // Laplacian variance (higher = sharper; > 60 good, > 120 crisp)
  brightness: number; // 0..255 average luminance
  isBlurry: boolean;
  isTooDark: boolean;
  isTooBright: boolean;
  overallScore: number; // Combined 0..100 score for best-frame selection
  label: string;
}

/**
 * Computes sharpness (Laplacian variance) and average brightness on a downsampled
 * grayscale copy (fast ~2-4ms even on low-end mobile CPUs).
 */
export function analyzeImageQuality(sourceCanvas: HTMLCanvasElement): ImageQualityReport {
  const sampleW = 240;
  const aspect = sourceCanvas.height / Math.max(1, sourceCanvas.width);
  const sampleH = Math.max(120, Math.round(sampleW * aspect));

  const tmp = document.createElement("canvas");
  tmp.width = sampleW;
  tmp.height = sampleH;
  const ctx = tmp.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    return {
      sharpnessScore: 100,
      brightness: 128,
      isBlurry: false,
      isTooDark: false,
      isTooBright: false,
      overallScore: 75,
      label: "Đạt chuẩn",
    };
  }

  ctx.drawImage(sourceCanvas, 0, 0, sampleW, sampleH);
  const { data } = ctx.getImageData(0, 0, sampleW, sampleH);
  const n = sampleW * sampleH;
  const gray = new Float32Array(n);

  let sumLum = 0;
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    const lum = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
    gray[i] = lum;
    sumLum += lum;
  }
  const brightness = sumLum / n;

  // 3x3 discrete Laplacian kernel: [0, 1, 0; 1, -4, 1; 0, 1, 0]
  let lapSum = 0;
  let lapSqSum = 0;
  let count = 0;
  for (let y = 1; y < sampleH - 1; y++) {
    const row = y * sampleW;
    for (let x = 1; x < sampleW - 1; x++) {
      const idx = row + x;
      const lap =
        gray[idx - sampleW] +
        gray[idx + sampleW] +
        gray[idx - 1] +
        gray[idx + 1] -
        4 * gray[idx];
      lapSum += lap;
      lapSqSum += lap * lap;
      count++;
    }
  }
  const meanLap = lapSum / Math.max(1, count);
  const sharpnessScore = lapSqSum / Math.max(1, count) - meanLap * meanLap;

  // Wipe temporary canvas from RAM
  ctx.clearRect(0, 0, sampleW, sampleH);
  tmp.width = 0;
  tmp.height = 0;

  const isBlurry = sharpnessScore < 45;
  const isTooDark = brightness < 58;
  const isTooBright = brightness > 225;

  // Compute combined 0..100 score favoring crispness + balanced lighting
  const sharpNorm = Math.min(1, sharpnessScore / 180);
  const brightPenalty = isTooDark ? 0.45 : isTooBright ? 0.3 : Math.abs(brightness - 135) / 255;
  const overallScore = Math.max(0, Math.min(100, Math.round(sharpNorm * 80 + (1 - brightPenalty) * 20)));

  let label = "Rõ nét · Đủ sáng";
  if (isTooDark) label = "Hơi tối · Nên bật Flash";
  else if (isTooBright) label = "Hơi chói sáng";
  else if (isBlurry) label = "Hơi mờ · Giữ chắc máy";

  return {
    sharpnessScore: Math.round(sharpnessScore * 10) / 10,
    brightness: Math.round(brightness),
    isBlurry,
    isTooDark,
    isTooBright,
    overallScore,
    label,
  };
}

/**
 * Enhances photo clarity in-RAM before sending to SMPLer-X:
 * 1. Adaptive brightness/contrast normalization (gentle gamma lift for dim rooms)
 * 2. Light Unsharp Mask (3x3 edge sharpening) so garment/body silhouettes are crisp
 */
export function enhancePhotoForAi(sourceCanvas: HTMLCanvasElement): HTMLCanvasElement {
  const maxDim = 1440;
  let w = sourceCanvas.width;
  let h = sourceCanvas.height;
  if (w > maxDim || h > maxDim) {
    const scale = maxDim / Math.max(w, h);
    w = Math.round(w * scale);
    h = Math.round(h * scale);
  }

  const out = document.createElement("canvas");
  out.width = w;
  out.height = h;
  const ctx = out.getContext("2d", { willReadFrequently: true });
  if (!ctx) return sourceCanvas;

  ctx.drawImage(sourceCanvas, 0, 0, w, h);
  const imgData = ctx.getImageData(0, 0, w, h);
  const data = imgData.data;
  const totalPixels = w * h;

  // 1. Estimate mean luminance for gentle auto-gamma correction
  let lumSum = 0;
  const stride = Math.max(1, Math.floor(totalPixels / 12000));
  let sampled = 0;
  for (let i = 0; i < totalPixels; i += stride) {
    const p = i * 4;
    lumSum += 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
    sampled++;
  }
  const avgLum = lumSum / Math.max(1, sampled);

  // Target comfortable mid-tone ~132; clamp gamma strictly within [0.72, 1.18]
  const gamma =
    avgLum < 105
      ? Math.max(0.72, Math.log(130 / 255) / Math.log(Math.max(25, avgLum) / 255))
      : avgLum > 195
      ? 1.15
      : 1.0;

  const lut = new Uint8ClampedArray(256);
  for (let v = 0; v < 256; v++) {
    // Gentle S-curve contrast + gamma
    const gVal = Math.pow(v / 255, gamma) * 255;
    const contrasted = (gVal - 128) * 1.06 + 128;
    lut[v] = Math.max(0, Math.min(255, Math.round(contrasted)));
  }

  const copy = new Uint8ClampedArray(data.length);
  for (let i = 0; i < data.length; i += 4) {
    copy[i] = lut[data[i]];
    copy[i + 1] = lut[data[i + 1]];
    copy[i + 2] = lut[data[i + 2]];
    copy[i + 3] = 255;
  }

  // 2. Light Unsharp Mask (amount = 0.35) for crisp body contours without halo artifacts
  const amount = 0.35;
  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const idx = (row + x) * 4;
      for (let c = 0; c < 3; c++) {
        const center = copy[idx + c];
        const blur =
          (copy[idx - 4 + c] +
            copy[idx + 4 + c] +
            copy[idx - w * 4 + c] +
            copy[idx + w * 4 + c] +
            center * 4) /
          8;
        const sharp = center + amount * (center - blur);
        data[idx + c] = sharp < 0 ? 0 : sharp > 255 ? 255 : sharp;
      }
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(imgData, 0, 0);
  return out;
}

export function wipeCanvas(canvas: HTMLCanvasElement | null) {
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
  canvas.width = 0;
  canvas.height = 0;
}

export function canvasToJpegBlob(canvas: HTMLCanvasElement, quality = 0.92): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error("Không thể tạo dữ liệu ảnh trên RAM."));
      },
      "image/jpeg",
      quality
    );
  });
}
