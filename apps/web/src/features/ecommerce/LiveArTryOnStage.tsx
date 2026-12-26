// ==============================================================================
// LiveArTryOnStage.tsx — Gương Thử Đồ Camera Trực Tiếp 30 FPS (Giai đoạn 2 - 0đ)
// Dùng MediaPipe Pose Landmarker (33 khớp xương) chạy ngay trên trình duyệt,
// tự tách nền áo & bám sát vai/ngực/eo/hông theo thời gian thực + hỗ trợ chụp
// khung hình đẩy thẳng sang AI Try-On HD (Giai đoạn 3 - Kaggle GPU).
// ==============================================================================

import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  Camera,
  RefreshCw,
  Wand2,
  Eye,
  EyeOff,
  AlertTriangle,
  SlidersHorizontal,
} from 'lucide-react';
import type { GarmentFitStyle } from './studioCatalog';

export interface LiveArTryOnStageProps {
  garmentName: string;
  garmentImageUrl: string;
  garmentType: 'top' | 'bottom' | 'full';
  gender: 'male' | 'female';
  fitStyle?: GarmentFitStyle;
  colorHex: string;
  recommendedSize: string;
  fitPct?: number;
  hasBodyProfile?: boolean;
  onCaptureForHdTryOn?: (personDataUrl: string) => void;
}

interface Landmark {
  x: number;
  y: number;
  z: number;
  visibility?: number;
}

interface SmoothedAnchor {
  cx: number;
  cy: number;
  width: number;
  height: number;
  angle: number;
}

const MEDIAPIPE_CDN =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs';
const MEDIAPIPE_WASM =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm';
const POSE_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task';

/**
 * Tách nền sáng / đơn sắc của ảnh quần áo thành Sprite PNG trong suốt trên RAM (0đ)
 */
function buildTransparentGarmentCanvas(imgUrl: string): Promise<HTMLCanvasElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const maxDim = 480;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const w = Math.max(32, Math.round(img.width * scale));
        const h = Math.max(32, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return resolve(null);
        ctx.drawImage(img, 0, 0, w, h);

        const imgData = ctx.getImageData(0, 0, w, h);
        const d = imgData.data;

        // Sample 4 corners to estimate background color
        const cornerIndices = [
          0,
          (w - 1) * 4,
          (h - 1) * w * 4,
          ((h - 1) * w + (w - 1)) * 4,
        ];
        let bgR = 0;
        let bgG = 0;
        let bgB = 0;
        cornerIndices.forEach((idx) => {
          bgR += d[idx];
          bgG += d[idx + 1];
          bgB += d[idx + 2];
        });
        bgR /= 4;
        bgG /= 4;
        bgB /= 4;

        // Only remove background if corners look relatively uniform/bright
        const isBrightBg = bgR > 195 && bgG > 195 && bgB > 195;
        const threshold = isBrightBg ? 52 : 34;

        // Flood-fill style edge-connected mask so inner white shirts aren't erased!
        const visited = new Uint8Array(w * h);
        const queue = new Int32Array(w * h);
        let head = 0;
        let tail = 0;

        const enqueue = (x: number, y: number) => {
          const idx = y * w + x;
          if (visited[idx]) return;
          const p = idx * 4;
          const dist = Math.hypot(d[p] - bgR, d[p + 1] - bgG, d[p + 2] - bgB);
          if (dist <= threshold) {
            visited[idx] = 1;
            queue[tail++] = idx;
          }
        };

        for (let x = 0; x < w; x++) {
          enqueue(x, 0);
          enqueue(x, h - 1);
        }
        for (let y = 0; y < h; y++) {
          enqueue(0, y);
          enqueue(w - 1, y);
        }

        while (head < tail) {
          const idx = queue[head++];
          const x = idx % w;
          const y = (idx - x) / w;
          d[idx * 4 + 3] = 0; // transparent

          if (x > 0) enqueue(x - 1, y);
          if (x < w - 1) enqueue(x + 1, y);
          if (y > 0) enqueue(x, y - 1);
          if (y < h - 1) enqueue(x, y + 1);
        }

        ctx.putImageData(imgData, 0, 0);
        resolve(canvas);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = imgUrl;
  });
}

export const LiveArTryOnStage: React.FC<LiveArTryOnStageProps> = ({
  garmentName,
  garmentImageUrl,
  garmentType,
  gender,
  fitStyle = 'regular',
  colorHex,
  recommendedSize,
  fitPct,
  hasBodyProfile = false,
  onCaptureForHdTryOn,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const landmarkerRef = useRef<any>(null);
  const garmentSpriteRef = useRef<HTMLCanvasElement | null>(null);
  const smoothAnchorRef = useRef<SmoothedAnchor | null>(null);
  const rafRef = useRef<number | null>(null);

  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [cameraReady, setCameraReady] = useState(false);
  const [modelStatus, setModelStatus] = useState<'loading' | 'ready' | 'fallback'>('loading');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showSkeleton, setShowSkeleton] = useState(false);
  const [garmentOpacity, setGarmentOpacity] = useState(0.92);
  const [garmentScale, setGarmentScale] = useState(1.0);
  const [showTune, setShowTune] = useState(false);
  const [poseDetected, setPoseDetected] = useState(false);
  const [fpsDisplay, setFpsDisplay] = useState(0);

  // Keep latest props accessible inside animation loop
  const propsRef = useRef({
    garmentType,
    gender,
    fitStyle,
    colorHex,
    showSkeleton,
    garmentOpacity,
    garmentScale,
    facingMode,
  });
  propsRef.current = {
    garmentType,
    gender,
    fitStyle,
    colorHex,
    showSkeleton,
    garmentOpacity,
    garmentScale,
    facingMode,
  };

  // Rebuild transparent garment sprite whenever garment image changes
  useEffect(() => {
    let cancelled = false;
    garmentSpriteRef.current = null;
    void buildTransparentGarmentCanvas(garmentImageUrl).then((spr) => {
      if (!cancelled) garmentSpriteRef.current = spr;
    });
    return () => {
      cancelled = true;
    };
  }, [garmentImageUrl]);

  // Load MediaPipe PoseLandmarker from CDN once
  useEffect(() => {
    let cancelled = false;
    const initPose = async () => {
      try {
        setModelStatus('loading');
        const visionMod: any = await import(/* @vite-ignore */ MEDIAPIPE_CDN);
        const fileset = await visionMod.FilesetResolver.forVisionTasks(MEDIAPIPE_WASM);
        const landmarker = await visionMod.PoseLandmarker.createFromOptions(fileset, {
          baseOptions: {
            modelAssetPath: POSE_MODEL_URL,
            delegate: 'GPU',
          },
          runningMode: 'VIDEO',
          numPoses: 1,
          minPoseDetectionConfidence: 0.45,
          minPosePresenceConfidence: 0.45,
          minTrackingConfidence: 0.45,
        });
        if (!cancelled) {
          landmarkerRef.current = landmarker;
          setModelStatus('ready');
        } else {
          landmarker.close?.();
        }
      } catch (err) {
        console.warn('[LiveArTryOn] MediaPipe GPU fallback:', err);
        if (!cancelled) setModelStatus('fallback');
      }
    };
    void initPose();
    return () => {
      cancelled = true;
      try {
        landmarkerRef.current?.close?.();
      } catch {
        // ignore
      }
      landmarkerRef.current = null;
    };
  }, []);

  // Start / restart webcam stream
  const startCamera = useCallback(async (mode: 'user' | 'environment') => {
    setErrorMsg(null);
    setCameraReady(false);
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      setErrorMsg('Trình duyệt không hỗ trợ Camera trực tiếp. Hãy mở bằng Safari hoặc Chrome.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: mode },
          width: { ideal: 720 },
          height: { ideal: 1280 },
        },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
        setCameraReady(true);
      }
    } catch (e: any) {
      setErrorMsg(
        e?.name === 'NotAllowedError'
          ? 'Bạn chưa cấp quyền Camera. Hãy cho phép truy cập Camera trong trình duyệt rồi bấm Thử lại.'
          : 'Không thể bật Camera. Kiểm tra xem ứng dụng khác có đang dùng Camera không.'
      );
    }
  }, []);

  useEffect(() => {
    void startCamera(facingMode);
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };
  }, [facingMode, startCamera]);

  // Real-time 30 FPS render + pose-tracked garment warp loop
  useEffect(() => {
    if (!cameraReady) return;
    let lastVideoTime = -1;
    let frameCount = 0;
    let fpsClock = performance.now();

    const drawLoop = () => {
      rafRef.current = requestAnimationFrame(drawLoop);
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (!video || !canvas || video.readyState < 2) return;

      const vw = video.videoWidth || 640;
      const vh = video.videoHeight || 480;
      if (canvas.width !== vw || canvas.height !== vh) {
        canvas.width = vw;
        canvas.height = vh;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const {
        garmentType: gType,
        gender: gGender,
        fitStyle: gFit,
        colorHex: gColor,
        showSkeleton: drawSkel,
        garmentOpacity: gOpacity,
        garmentScale: gScale,
        facingMode: fMode,
      } = propsRef.current;

      const mirror = fMode === 'user';

      // 1. Draw live video frame
      ctx.save();
      if (mirror) {
        ctx.translate(vw, 0);
        ctx.scale(-1, 1);
      }
      ctx.drawImage(video, 0, 0, vw, vh);
      ctx.restore();

      // 2. Run MediaPipe Pose inference
      let landmarks: Landmark[] | null = null;
      const nowMs = performance.now();
      if (landmarkerRef.current && video.currentTime !== lastVideoTime) {
        lastVideoTime = video.currentTime;
        try {
          const res = landmarkerRef.current.detectForVideo(video, nowMs);
          if (res?.landmarks?.[0]?.length >= 25) {
            landmarks = res.landmarks[0];
          }
        } catch {
          // ignore transient frame error
        }
      }

      // Compute anchor from landmarks (11: L-shoulder, 12: R-shoulder, 23: L-hip, 24: R-hip, 25/26: knees)
      const mapPt = (lm: Landmark) => ({
        x: (mirror ? 1 - lm.x : lm.x) * vw,
        y: lm.y * vh,
        vis: lm.visibility ?? 0.8,
      });

      if (landmarks) {
        const ls = mapPt(landmarks[11]);
        const rs = mapPt(landmarks[12]);
        const lh = mapPt(landmarks[23]);
        const rh = mapPt(landmarks[24]);
        const lk = mapPt(landmarks[25]);
        const rk = mapPt(landmarks[26]);

        const shoulderValid = ls.vis > 0.35 && rs.vis > 0.35;
        if (shoulderValid) {
          setPoseDetected(true);
          const shoulderCx = (ls.x + rs.x) / 2;
          const shoulderCy = (ls.y + rs.y) / 2;
          const hipCx = (lh.x + rh.x) / 2;
          const hipCy = (lh.y + rh.y) / 2;
          const kneeCy = (lk.y + rk.y) / 2;

          const shoulderDist = Math.hypot(rs.x - ls.x, rs.y - ls.y);
          const hipDist = Math.hypot(rh.x - lh.x, rh.y - lh.y);
          const torsoLen = Math.max(shoulderDist * 1.15, Math.hypot(hipCx - shoulderCx, hipCy - shoulderCy));

          // Angle between shoulders (always right-side up)
          const leftMost = ls.x < rs.x ? ls : rs;
          const rightMost = ls.x < rs.x ? rs : ls;
          const angle = Math.atan2(rightMost.y - leftMost.y, rightMost.x - leftMost.x);

          // Gender + FitStyle width multiplier
          const genderFactor = gGender === 'female' ? 0.94 : 1.04;
          const fitFactor = gFit === 'oversize' ? 1.16 : gFit === 'slim' ? 0.92 : 1.0;

          let target: SmoothedAnchor;
          if (gType === 'bottom') {
            const legLen = Math.max(torsoLen * 1.15, Math.abs(kneeCy - hipCy) * 1.75);
            target = {
              cx: hipCx,
              cy: hipCy + legLen * 0.44,
              width: Math.max(hipDist * 1.65, shoulderDist * 0.95) * fitFactor * gScale,
              height: legLen * gScale,
              angle: angle * 0.4,
            };
          } else if (gType === 'full') {
            const fullLen = Math.max(torsoLen * 1.9, Math.abs(kneeCy - shoulderCy) * 1.25);
            target = {
              cx: (shoulderCx + hipCx) / 2,
              cy: shoulderCy + fullLen * 0.46,
              width: shoulderDist * 1.72 * genderFactor * fitFactor * gScale,
              height: fullLen * 1.05 * gScale,
              angle,
            };
          } else {
            // top (shirt / polo / hoodie / blazer)
            target = {
              cx: shoulderCx * 0.6 + hipCx * 0.4,
              cy: shoulderCy + torsoLen * 0.48,
              width: shoulderDist * 1.78 * genderFactor * fitFactor * gScale,
              height: torsoLen * 1.24 * gScale,
              angle,
            };
          }

          // EMA Smoothing to eliminate jitter
          const prev = smoothAnchorRef.current;
          if (!prev) {
            smoothAnchorRef.current = target;
          } else {
            const a = 0.35;
            smoothAnchorRef.current = {
              cx: prev.cx + (target.cx - prev.cx) * a,
              cy: prev.cy + (target.cy - prev.cy) * a,
              width: prev.width + (target.width - prev.width) * a,
              height: prev.height + (target.height - prev.height) * a,
              angle: prev.angle + (target.angle - prev.angle) * a,
            };
          }

          // 3. Draw garment overlay aligned to tracked torso
          const cur = smoothAnchorRef.current;
          ctx.save();
          ctx.translate(cur.cx, cur.cy);
          ctx.rotate(cur.angle);
          ctx.globalAlpha = gOpacity;

          const sprite = garmentSpriteRef.current;
          if (sprite) {
            ctx.drawImage(sprite, -cur.width / 2, -cur.height / 2, cur.width, cur.height);
          } else {
            // Subtle translucent silhouette fallback while image loads
            ctx.fillStyle = gColor;
            ctx.beginPath();
            ctx.roundRect(-cur.width / 2, -cur.height / 2, cur.width, cur.height, 24);
            ctx.fill();
          }
          ctx.restore();

          // Optional Pose Skeleton Overlay
          if (drawSkel) {
            ctx.save();
            ctx.strokeStyle = '#22D3EE';
            ctx.fillStyle = '#34D399';
            ctx.lineWidth = 3;
            const pairs = [
              [ls, rs],
              [ls, lh],
              [rs, rh],
              [lh, rh],
              [lh, lk],
              [rh, rk],
            ];
            pairs.forEach(([p1, p2]) => {
              ctx.beginPath();
              ctx.moveTo(p1.x, p1.y);
              ctx.lineTo(p2.x, p2.y);
              ctx.stroke();
            });
            [ls, rs, lh, rh].forEach((p) => {
              ctx.beginPath();
              ctx.arc(p.x, p.y, 5, 0, Math.PI * 2);
              ctx.fill();
            });
            ctx.restore();
          }
        } else {
          setPoseDetected(false);
        }
      } else {
        setPoseDetected(false);
      }

      // Update FPS counter once per second
      frameCount++;
      if (nowMs - fpsClock >= 1000) {
        setFpsDisplay(frameCount);
        frameCount = 0;
        fpsClock = nowMs;
      }
    };

    rafRef.current = requestAnimationFrame(drawLoop);
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [cameraReady]);

  // Capture clean raw video frame (without AR overlay) to send to Phase 3 Kaggle GPU HD Try-On!
  const handleCaptureHd = () => {
    const video = videoRef.current;
    if (!video || !onCaptureForHdTryOn) return;
    const vw = video.videoWidth || 720;
    const vh = video.videoHeight || 960;
    const tmp = document.createElement('canvas');
    tmp.width = vw;
    tmp.height = vh;
    const ctx = tmp.getContext('2d');
    if (!ctx) return;
    if (facingMode === 'user') {
      ctx.translate(vw, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, 0, 0, vw, vh);
    const dataUrl = tmp.toDataURL('image/jpeg', 0.92);
    onCaptureForHdTryOn(dataUrl);
  };

  return (
    <div className="relative w-full h-full flex flex-col items-center justify-center rounded-2xl overflow-hidden bg-slate-950 border border-white/15">
      {/* Hidden source video element */}
      <video ref={videoRef} playsInline muted className="hidden" />

      {errorMsg ? (
        <div className="p-6 text-center space-y-3 max-w-xs">
          <AlertTriangle size={28} className="text-amber-400 mx-auto" />
          <p className="text-xs font-bold text-white leading-relaxed">{errorMsg}</p>
          <button
            type="button"
            onClick={() => void startCamera(facingMode)}
            className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-black cursor-pointer"
          >
            Thử bật lại Camera
          </button>
        </div>
      ) : (
        <>
          <canvas
            ref={canvasRef}
            className="w-full h-full object-contain bg-black"
          />

          {/* Top Live AR Status Pills */}
          <div className="absolute top-2.5 inset-x-2.5 flex items-center justify-between gap-2 z-20 pointer-events-none">
            <div className="flex items-center gap-1.5 pointer-events-auto">
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-black backdrop-blur-md border ${
                  poseDetected
                    ? 'bg-emerald-500/25 text-emerald-200 border-emerald-400/50'
                    : 'bg-amber-500/25 text-amber-200 border-amber-400/50'
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full ${
                    poseDetected ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'
                  }`}
                />
                {modelStatus === 'loading'
                  ? 'Đang nạp MediaPipe Pose...'
                  : poseDetected
                    ? `AR Live · ${fpsDisplay || 30} FPS`
                    : 'Đứng lùi 1.5–2m thấy rõ vai & hông'}
              </span>
            </div>

            <div className="flex items-center gap-1 pointer-events-auto">
              <button
                type="button"
                onClick={() => setShowSkeleton((v) => !v)}
                className={`p-1.5 rounded-lg border backdrop-blur-md cursor-pointer ${
                  showSkeleton
                    ? 'bg-cyan-500/30 border-cyan-400 text-cyan-200'
                    : 'bg-stone-950/75 border-white/20 text-stone-200'
                }`}
                title="Bật/tắt khung khớp xương"
              >
                {showSkeleton ? <Eye size={13} /> : <EyeOff size={13} />}
              </button>
              <button
                type="button"
                onClick={() => setShowTune((v) => !v)}
                className={`p-1.5 rounded-lg border backdrop-blur-md cursor-pointer ${
                  showTune
                    ? 'bg-blue-500/30 border-blue-400 text-blue-200'
                    : 'bg-stone-950/75 border-white/20 text-stone-200'
                }`}
                title="Tinh chỉnh độ rộng & độ mờ áo"
              >
                <SlidersHorizontal size={13} />
              </button>
              <button
                type="button"
                onClick={() => setFacingMode((m) => (m === 'user' ? 'environment' : 'user'))}
                className="p-1.5 rounded-lg bg-stone-950/75 border border-white/20 text-white hover:bg-white/20 backdrop-blur-md cursor-pointer"
                title="Đổi camera trước / sau"
              >
                <RefreshCw size={13} />
              </button>
            </div>
          </div>

          {/* Optional Fine-Tune Popover */}
          {showTune && (
            <div className="absolute top-12 right-2.5 z-30 w-52 p-3 rounded-xl bg-stone-950/90 border border-white/20 backdrop-blur-md space-y-2.5 text-[11px] text-white shadow-xl">
              <div>
                <div className="flex justify-between mb-1">
                  <span className="text-stone-300 font-bold">Cỡ áo hiển thị</span>
                  <span className="font-mono text-cyan-300">{Math.round(garmentScale * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0.75}
                  max={1.35}
                  step={0.05}
                  value={garmentScale}
                  onChange={(e) => setGarmentScale(Number(e.target.value))}
                  className="w-full accent-cyan-400"
                />
              </div>
              <div>
                <div className="flex justify-between mb-1">
                  <span className="text-stone-300 font-bold">Độ đậm vải</span>
                  <span className="font-mono text-cyan-300">{Math.round(garmentOpacity * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0.5}
                  max={1.0}
                  step={0.05}
                  value={garmentOpacity}
                  onChange={(e) => setGarmentOpacity(Number(e.target.value))}
                  className="w-full accent-cyan-400"
                />
              </div>
            </div>
          )}

          {/* Bottom Action Overlay: Recommended Size + Capture for Kaggle GPU HD Try-On */}
          <div className="absolute bottom-3 inset-x-3 z-20 flex items-center justify-between gap-2">
            <div className="px-2.5 py-1.5 rounded-xl bg-stone-950/80 border border-white/15 backdrop-blur-md text-[10px] text-white min-w-0">
              <span className="font-black block truncate">{garmentName}</span>
              <span className="text-emerald-300 font-mono font-bold">
                {hasBodyProfile
                  ? `Gợi ý Size ${recommendedSize}${fitPct ? ` (${fitPct}%)` : ''}`
                  : `Form ${gender === 'female' ? 'Nữ' : 'Nam'} · AR 0đ`}
              </span>
            </div>

            {onCaptureForHdTryOn && (
              <button
                type="button"
                onClick={handleCaptureHd}
                disabled={!cameraReady}
                className="px-3 py-2 rounded-xl bg-gradient-to-r from-purple-600 to-fuchsia-600 hover:from-purple-500 hover:to-fuchsia-500 text-white font-black text-[11px] flex items-center gap-1.5 shadow-lg cursor-pointer shrink-0 disabled:opacity-50"
                title="Chụp khung hình hiện tại và chạy AI Try-On HD siêu thực trên Kaggle GPU"
              >
                <Wand2 size={13} />
                <span>Chụp Mặc Thử HD</span>
              </button>
            )}
          </div>

          {!cameraReady && (
            <div className="absolute inset-0 flex items-center justify-center bg-slate-950/80 z-10">
              <div className="flex items-center gap-2 text-xs font-bold text-cyan-200">
                <Camera size={16} className="animate-pulse" />
                <span>Đang bật Gương Thử Đồ Live 30 FPS...</span>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};
