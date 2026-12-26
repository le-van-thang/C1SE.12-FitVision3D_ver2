// ============================================================
// ZERO-STORAGE MOBILE & DESKTOP CAMERA MODAL
// - Direct WebRTC getUserMedia capture into RAM Canvas -> Blob (NEVER saved to device gallery!)
// - Public Privacy Shield (blurs live preview so bystanders in malls/public can't see your face/body)
// - 2 Modes: Crisp HD Photo Capture + 3-Second Smart Video Best-Frame Picker (Laplacian sharpness)
// - Hardware LED Torch (Android Chrome) + Screen Flash (iOS Safari / Front Cam)
// - Countdown Timer (0s / 3s / 5s) + Front/Rear Camera Switch + Auto-Enhance AI
// - Full 100dvh + env(safe-area-inset-*) responsive layout for iPhone, Android, iPad, Desktop
// ============================================================
import React, { useEffect, useRef, useState, useCallback } from "react";
import {
  X,
  Camera,
  Video,
  SwitchCamera,
  Zap,
  ZapOff,
  Timer,
  Sparkles,
  ShieldCheck,
  AlertTriangle,
  Loader2,
} from "lucide-react";
import { PoseGuideOverlay } from "./PoseGuideOverlay";
import {
  analyzeImageQuality,
  enhancePhotoForAi,
  canvasToJpegBlob,
  wipeCanvas,
  type ImageQualityReport,
} from "../../utils/imageEnhancer";

export interface ZeroStorageCaptureResult {
  blob: Blob;
  previewUrl: string | null; // null if privacyShield is ON (never displayed on screen!)
  sideBlob?: Blob;
  sidePreviewUrl?: string | null;
  privacyShieldUsed: boolean;
  enhanced: boolean;
  mode: "photo" | "video_best_frame";
  quality: ImageQualityReport;
}

export interface ZeroStorageCameraModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCaptureComplete: (result: ZeroStorageCaptureResult) => void;
  /** Mở thẳng ở chế độ chụp 1 góc nghiêng (khi bấm từ thẻ Ảnh nghiêng tùy chọn) */
  singlePoseMode?: "front" | "side";
}

function playSoftBeep(freq = 880, durationMs = 110) {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = freq;
    gain.gain.value = 0.08;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    window.setTimeout(() => {
      osc.stop();
      void ctx.close().catch(() => undefined);
    }, durationMs);
  } catch {
    // ignore audio restrictions on muted mobile devices
  }
}

export const ZeroStorageCameraModal: React.FC<ZeroStorageCameraModalProps> = ({
  isOpen,
  onClose,
  onCaptureComplete,
  singlePoseMode,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const countdownTimerRef = useRef<number | null>(null);

  const [facingMode, setFacingMode] = useState<"environment" | "user">("environment");
  const [captureMode, setCaptureMode] = useState<"photo" | "video">("photo");
  const [dualViewEnabled, setDualViewEnabled] = useState<boolean>(false);
  const [poseStep, setPoseStep] = useState<"front" | "side">("front");
  const [pendingFrontResult, setPendingFrontResult] = useState<ZeroStorageCaptureResult | null>(null);
  const [autoEnhance, setAutoEnhance] = useState<boolean>(true);
  const [flashOn, setFlashOn] = useState<boolean>(false);
  const [hasHardwareTorch, setHasHardwareTorch] = useState<boolean>(false);
  const [screenFlashActive, setScreenFlashActive] = useState<boolean>(false);
  const [timerSec, setTimerSec] = useState<0 | 3 | 5>(3);
  const [countdown, setCountdown] = useState<number | null>(null);

  const [isStarting, setIsStarting] = useState<boolean>(false);
  const [isCapturing, setIsCapturing] = useState<boolean>(false);
  const [videoProgress, setVideoProgress] = useState<number>(0);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [liveQuality, setLiveQuality] = useState<ImageQualityReport | null>(null);
  const [resolutionLabel, setResolutionLabel] = useState<string>("");

  const stopStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // ignore
        }
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setHasHardwareTorch(false);
  }, []);

  const startStream = useCallback(
    async (mode: "environment" | "user") => {
      stopStream();
      setIsStarting(true);
      setCameraError(null);

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setIsStarting(false);
        setCameraError(
          "Trình duyệt không hỗ trợ mở Camera trực tiếp (trên điện thoại cần truy cập qua HTTPS). Bạn vẫn có thể dùng nút Tải ảnh có sẵn."
        );
        return;
      }

      try {
        // Request highest crisp resolution (Full HD / 4K ideal)
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            facingMode: { ideal: mode },
            width: { ideal: 1920, min: 720 },
            height: { ideal: 1080, min: 720 },
          },
        });
        streamRef.current = stream;

        const track = stream.getVideoTracks()[0];
        if (track) {
          const settings = track.getSettings?.();
          if (settings?.width && settings?.height) {
            setResolutionLabel(`${settings.width}×${settings.height}`);
          }
          const caps = (track.getCapabilities?.() ?? {}) as Record<string, unknown>;
          const torchSupported = Boolean(caps.torch);
          setHasHardwareTorch(torchSupported);
          if (torchSupported && flashOn && mode === "environment") {
            try {
              await track.applyConstraints({ advanced: [{ torch: true } as MediaTrackConstraintSet] });
            } catch {
              // ignore torch constraint errors on unsupported devices
            }
          }
        }

        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => undefined);
        }
      } catch (err: any) {
        const name = err?.name || "";
        if (name === "NotAllowedError" || name === "PermissionDeniedError") {
          setCameraError("Bạn đã từ chối quyền Camera. Hãy cấp quyền Camera cho trình duyệt rồi thử lại.");
        } else if (name === "NotFoundError" || name === "DevicesNotFoundError") {
          setCameraError("Không tìm thấy Camera trên thiết bị này.");
        } else {
          setCameraError(`Không thể mở Camera (${err?.message || "Lỗi thiết bị"}).`);
        }
      } finally {
        setIsStarting(false);
      }
    },
    [stopStream, flashOn]
  );

  // Sync modal open/close with camera lifecycle
  useEffect(() => {
    if (!isOpen) {
      if (countdownTimerRef.current) {
        window.clearInterval(countdownTimerRef.current);
        countdownTimerRef.current = null;
      }
      stopStream();
      setCountdown(null);
      setIsCapturing(false);
      setVideoProgress(0);
      setPendingFrontResult(null);
      setPoseStep(singlePoseMode === "side" ? "side" : "front");
      if (singlePoseMode === "side") setDualViewEnabled(false);
      return;
    }
    setPoseStep(singlePoseMode === "side" ? "side" : "front");
    if (singlePoseMode === "side") setDualViewEnabled(false);
    void startStream(facingMode);
    return () => {
      if (countdownTimerRef.current) {
        window.clearInterval(countdownTimerRef.current);
        countdownTimerRef.current = null;
      }
      stopStream();
    };
  }, [isOpen, facingMode, singlePoseMode, startStream, stopStream]);

  // Toggle hardware torch live when user presses flash button on Android rear camera
  useEffect(() => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track || !hasHardwareTorch || facingMode !== "environment") return;
    track
      .applyConstraints({ advanced: [{ torch: flashOn } as MediaTrackConstraintSet] })
      .catch(() => undefined);
  }, [flashOn, hasHardwareTorch, facingMode]);

  // Periodic live sharpness & brightness meter (every 900ms, low CPU cost)
  useEffect(() => {
    if (!isOpen || isCapturing) return;
    const id = window.setInterval(() => {
      const video = videoRef.current;
      if (!video || video.readyState < 2 || !video.videoWidth) return;
      const probe = document.createElement("canvas");
      probe.width = 240;
      probe.height = Math.round((240 * video.videoHeight) / Math.max(1, video.videoWidth));
      const ctx = probe.getContext("2d");
      if (!ctx) return;
      ctx.drawImage(video, 0, 0, probe.width, probe.height);
      const q = analyzeImageQuality(probe);
      wipeCanvas(probe);
      setLiveQuality(q);
    }, 900);
    return () => window.clearInterval(id);
  }, [isOpen, isCapturing]);

  const grabCurrentVideoFrame = (video: HTMLVideoElement): HTMLCanvasElement => {
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth || 1280;
    canvas.height = video.videoHeight || 720;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      if (facingMode === "user") {
        ctx.translate(canvas.width, 0);
        ctx.scale(-1, 1);
      }
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    }
    return canvas;
  };

  const executePhotoCapture = useCallback(async () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    setIsCapturing(true);

    try {
      // Trigger Screen Flash if flash is ON and hardware torch is unavailable (iOS Safari / Front Cam)
      if (flashOn && (!hasHardwareTorch || facingMode === "user")) {
        setScreenFlashActive(true);
        await new Promise((r) => setTimeout(r, 220));
      }

      let rawCanvas: HTMLCanvasElement | null = null;

      // Try native ImageCapture API for full sensor resolution on supported Android Chrome
      const track = streamRef.current?.getVideoTracks()[0];
      const ImageCaptureCtor = (window as any).ImageCapture;
      if (track && typeof ImageCaptureCtor === "function" && facingMode === "environment") {
        try {
          const ic = new ImageCaptureCtor(track);
          const photoBlob: Blob = await ic.takePhoto();
          const bmp = await createImageBitmap(photoBlob);
          rawCanvas = document.createElement("canvas");
          rawCanvas.width = bmp.width;
          rawCanvas.height = bmp.height;
          const ctx = rawCanvas.getContext("2d");
          ctx?.drawImage(bmp, 0, 0);
          bmp.close();
        } catch {
          rawCanvas = null;
        }
      }

      if (!rawCanvas) {
        rawCanvas = grabCurrentVideoFrame(video);
      }

      setScreenFlashActive(false);

      const quality = analyzeImageQuality(rawCanvas);
      const finalCanvas = autoEnhance ? enhancePhotoForAi(rawCanvas) : rawCanvas;
      const blob = await canvasToJpegBlob(finalCanvas, 0.92);
      const previewUrl = URL.createObjectURL(blob);

      if (finalCanvas !== rawCanvas) wipeCanvas(finalCanvas);
      wipeCanvas(rawCanvas);
      playSoftBeep(920, 120);

      // Nếu bật chế độ 2 góc và vừa chụp xong Ảnh 1 (chính diện) -> tự chuyển sang bước chụp Nghiêng 90°!
      if (dualViewEnabled && poseStep === "front" && singlePoseMode !== "side") {
        const frontRes: ZeroStorageCaptureResult = {
          blob,
          previewUrl,
          privacyShieldUsed: false,
          enhanced: autoEnhance,
          mode: "photo",
          quality,
        };
        setPendingFrontResult(frontRes);
        setPoseStep("side");
        setIsCapturing(false);

        // Tự động đếm ngược 4 giây để 1 người tự xoay ngang 90° không cần chạm điện thoại
        let rem = 4;
        setCountdown(rem);
        countdownTimerRef.current = window.setInterval(() => {
          rem -= 1;
          if (rem <= 0) {
            if (countdownTimerRef.current) {
              window.clearInterval(countdownTimerRef.current);
              countdownTimerRef.current = null;
            }
            setCountdown(null);
            // Trigger capture for side step via DOM button click to read latest closure safely
            document.getElementById("fv3d-cam-shutter-btn")?.click();
          } else {
            playSoftBeep(660, 70);
            setCountdown(rem);
          }
        }, 1000);
        return;
      }

      stopStream();

      if (pendingFrontResult && poseStep === "side") {
        onCaptureComplete({
          ...pendingFrontResult,
          sideBlob: blob,
          sidePreviewUrl: previewUrl,
        });
        setPendingFrontResult(null);
        return;
      }

      onCaptureComplete({
        blob,
        previewUrl,
        privacyShieldUsed: false,
        enhanced: autoEnhance,
        mode: "photo",
        quality,
      });
    } catch (e: any) {
      setScreenFlashActive(false);
      setCameraError(e?.message || "Lỗi khi chụp ảnh trên RAM.");
    } finally {
      setIsCapturing(false);
    }
  }, [flashOn, hasHardwareTorch, facingMode, autoEnhance, dualViewEnabled, poseStep, singlePoseMode, pendingFrontResult, stopStream, onCaptureComplete]);

  const executeSmartVideoCapture = useCallback(async () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    setIsCapturing(true);
    setVideoProgress(0);

    const totalFrames = 10;
    const intervalMs = 300; // 3 seconds total
    let bestCanvas: HTMLCanvasElement | null = null;
    let bestQuality: ImageQualityReport | null = null;

    try {
      for (let i = 0; i < totalFrames; i++) {
        if (!videoRef.current || !streamRef.current) break;
        const frameCanvas = grabCurrentVideoFrame(videoRef.current);
        const q = analyzeImageQuality(frameCanvas);

        if (!bestQuality || q.overallScore > bestQuality.overallScore) {
          wipeCanvas(bestCanvas);
          bestCanvas = frameCanvas;
          bestQuality = q;
        } else {
          wipeCanvas(frameCanvas);
        }

        setVideoProgress(Math.round(((i + 1) / totalFrames) * 100));
        if (i < totalFrames - 1) {
          await new Promise((r) => setTimeout(r, intervalMs));
        }
      }

      if (!bestCanvas || !bestQuality) {
        throw new Error("Không trích xuất được khung hình hợp lệ từ video.");
      }

      const finalCanvas = autoEnhance ? enhancePhotoForAi(bestCanvas) : bestCanvas;
      const blob = await canvasToJpegBlob(finalCanvas, 0.92);
      const previewUrl = URL.createObjectURL(blob);

      if (finalCanvas !== bestCanvas) wipeCanvas(finalCanvas);
      wipeCanvas(bestCanvas);
      stopStream();

      onCaptureComplete({
        blob,
        previewUrl,
        privacyShieldUsed: false,
        enhanced: autoEnhance,
        mode: "video_best_frame",
        quality: bestQuality,
      });
    } catch (e: any) {
      wipeCanvas(bestCanvas);
      setCameraError(e?.message || "Lỗi khi quét video 3 giây.");
    } finally {
      setIsCapturing(false);
      setVideoProgress(0);
    }
  }, [autoEnhance, stopStream, onCaptureComplete]);

  const handleSkipSideAndFinish = () => {
    if (countdownTimerRef.current) {
      window.clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
    setCountdown(null);
    if (pendingFrontResult) {
      const done = pendingFrontResult;
      setPendingFrontResult(null);
      stopStream();
      onCaptureComplete(done);
    }
  };

  const handleTrigger = () => {
    if (isCapturing || isStarting || cameraError) return;
    // Khi đang ở bước 2 tự động (đã chụp xong ảnh thẳng) mà nút shutter được gọi -> chụp luôn ảnh nghiêng
    if (pendingFrontResult && poseStep === "side" && countdown === null) {
      void executePhotoCapture();
      return;
    }
    if (timerSec === 0) {
      if (captureMode === "photo" || dualViewEnabled) void executePhotoCapture();
      else void executeSmartVideoCapture();
      return;
    }

    let remaining = timerSec;
    setCountdown(remaining);
    countdownTimerRef.current = window.setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) {
        if (countdownTimerRef.current) {
          window.clearInterval(countdownTimerRef.current);
          countdownTimerRef.current = null;
        }
        setCountdown(null);
        if (captureMode === "photo" || dualViewEnabled) void executePhotoCapture();
        else void executeSmartVideoCapture();
      } else {
        playSoftBeep(660, 70);
        setCountdown(remaining);
      }
    }, 1000);
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[100] bg-slate-950 text-white flex flex-col select-none overflow-hidden"
      style={{
        height: "100dvh",
        paddingTop: "env(safe-area-inset-top)",
        paddingBottom: "env(safe-area-inset-bottom)",
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Zero-Storage AI 3D Camera"
    >
      {/* Screen Flash white overlay for iOS Safari / Front Camera */}
      {screenFlashActive && (
        <div className="fixed inset-0 z-[120] bg-white pointer-events-none transition-opacity duration-150" />
      )}

      {/* Top Bar */}
      <div className="relative z-20 flex items-center justify-between gap-2 px-3 sm:px-5 py-3 bg-gradient-to-b from-slate-950/95 via-slate-950/75 to-transparent">
        <div className="flex items-center gap-2 min-w-0">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-black px-2.5 py-1 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-400/40 shrink-0">
            <ShieldCheck size={13} />
            <span>0 KB Lưu Máy</span>
          </span>
          {resolutionLabel && (
            <span className="hidden sm:inline-flex text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-white/10 text-slate-200 border border-white/15">
              {resolutionLabel}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2">
          {/* Auto-Enhance Toggle */}
          <button
            type="button"
            onClick={() => setAutoEnhance((v) => !v)}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full text-[11px] font-bold border transition-all cursor-pointer whitespace-nowrap shrink-0 ${
              autoEnhance
                ? "bg-amber-500/25 text-amber-200 border-amber-400/50"
                : "bg-white/10 text-slate-300 border-white/20"
            }`}
            title="Tự động cân bằng sáng & làm nét ảnh trước khi gửi AI"
          >
            <Sparkles size={13} />
            <span>{autoEnhance ? "Làm nét" : "Ảnh gốc"}</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-full bg-white/10 hover:bg-rose-600 text-white flex items-center justify-center transition-colors cursor-pointer"
            aria-label="Đóng camera"
          >
            <X size={18} />
          </button>
        </div>
      </div>

      {/* Live Camera Viewport */}
      <div className="relative flex-1 min-h-0 w-full flex items-center justify-center bg-black overflow-hidden">
        {cameraError ? (
          <div className="max-w-sm mx-4 p-5 rounded-2xl bg-slate-900 border border-rose-500/40 text-center space-y-3">
            <AlertTriangle size={32} className="text-amber-400 mx-auto" />
            <p className="text-sm font-bold text-white leading-relaxed">{cameraError}</p>
            <button
              type="button"
              onClick={() => void startStream(facingMode)}
              className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-xs font-black text-white cursor-pointer"
            >
              Thử mở lại Camera
            </button>
          </div>
        ) : (
          <>
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className="w-full h-full object-cover"
              style={{
                transform: facingMode === "user" ? "scaleX(-1)" : "none",
              }}
            />

            {/* A-Pose / Side-View Alignment Guide Overlay */}
            <div className="absolute inset-0 pointer-events-none flex items-center justify-center p-4">
              <PoseGuideOverlay
                mode={poseStep}
                isAligned={liveQuality ? !liveQuality.isBlurry && !liveQuality.isTooDark : false}
              />
            </div>

            {/* Active Pose Step Badge (gọn đẹp trên mobile) */}
            {(dualViewEnabled || singlePoseMode === "side") && (
              <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 px-3 py-1 rounded-full text-[11px] font-black bg-indigo-950/85 text-cyan-200 border border-cyan-400/50 backdrop-blur-md whitespace-nowrap">
                {singlePoseMode === "side"
                  ? "Góc Nghiêng 90° · Khép gọn 2 tay dọc thân"
                  : poseStep === "front"
                  ? "Bước 1/2 · Đứng thẳng dáng chữ A"
                  : "Bước 2/2 · Xoay ngang 90°, khép tay dọc thân"}
              </div>
            )}

            {/* Live Quality Meter Pill */}
            {liveQuality && !isCapturing && countdown === null && (
              <div
                className={`absolute bottom-4 left-1/2 -translate-x-1/2 z-20 px-3 py-1 rounded-full text-[11px] font-bold border backdrop-blur-md whitespace-nowrap ${
                  liveQuality.isBlurry || liveQuality.isTooDark
                    ? "bg-amber-950/80 text-amber-200 border-amber-400/50"
                    : "bg-emerald-950/80 text-emerald-200 border-emerald-400/50"
                }`}
              >
                {liveQuality.label} · Điểm nét {liveQuality.overallScore}/100
              </div>
            )}

            {/* Countdown Big Overlay */}
            {countdown !== null && (
              <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-slate-950/40 backdrop-blur-[2px] px-4 text-center">
                <div className="text-8xl font-black text-white drop-shadow-2xl animate-pulse">
                  {countdown}
                </div>
                <p className="mt-3 text-sm font-bold text-blue-200 bg-slate-900/85 px-4 py-1.5 rounded-full">
                  {poseStep === "side"
                    ? "Xoay ngang 90° · Khép gọn 2 tay dọc thân"
                    : "Đứng thẳng dáng chữ A (dang tay 30°)"}
                </p>
                {pendingFrontResult && poseStep === "side" && (
                  <button
                    type="button"
                    onClick={handleSkipSideAndFinish}
                    className="mt-4 px-4 py-2 rounded-full bg-white/15 hover:bg-white/25 border border-white/30 text-xs font-bold text-white cursor-pointer"
                  >
                    Bỏ qua góc nghiêng · Dùng 1 ảnh luôn
                  </button>
                )}
              </div>
            )}

            {/* Video 3s Smart Scanning Progress Overlay */}
            {isCapturing && captureMode === "video" && (
              <div className="absolute inset-x-6 bottom-6 z-30 bg-slate-900/90 border border-blue-400/40 rounded-2xl p-3.5 space-y-2 backdrop-blur-md">
                <div className="flex items-center justify-between text-xs font-bold">
                  <span className="text-blue-300 flex items-center gap-1.5">
                    <Loader2 size={14} className="animate-spin" />
                    Đang quét 3 giây &amp; chọn khung hình nét nhất...
                  </span>
                  <span className="font-mono text-white">{videoProgress}%</span>
                </div>
                <div className="w-full h-2 rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className="h-full bg-blue-500 transition-all duration-200"
                    style={{ width: `${videoProgress}%` }}
                  />
                </div>
              </div>
            )}

            {isStarting && (
              <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-slate-950/80 gap-2">
                <Loader2 size={30} className="animate-spin text-blue-400" />
                <span className="text-xs font-bold text-slate-300">Đang mở Camera HD...</span>
              </div>
            )}
          </>
        )}
      </div>

      {/* Bottom Controls Bar */}
      <div className="relative z-20 bg-slate-950/95 border-t border-white/10 px-4 pt-3 pb-4 space-y-3">
        {/* Mode Switcher: 1 Ảnh | 2 Ảnh (Thẳng + Nghiêng) | Quay 3s */}
        {singlePoseMode !== "side" && (
          <div className="flex items-center justify-center gap-1.5 flex-wrap">
            <button
              type="button"
              disabled={isCapturing || Boolean(pendingFrontResult)}
              onClick={() => {
                setCaptureMode("photo");
                setDualViewEnabled(false);
                setPoseStep("front");
              }}
              className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-[11px] font-black transition-all cursor-pointer ${
                captureMode === "photo" && !dualViewEnabled
                  ? "bg-white text-slate-950"
                  : "bg-white/10 text-slate-300 hover:bg-white/20"
              }`}
            >
              <Camera size={12} />
              <span>1 Ảnh (Nhanh)</span>
            </button>
            <button
              type="button"
              disabled={isCapturing || Boolean(pendingFrontResult)}
              onClick={() => {
                setCaptureMode("photo");
                setDualViewEnabled(true);
                setPoseStep("front");
              }}
              className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-[11px] font-black transition-all cursor-pointer ${
                dualViewEnabled
                  ? "bg-cyan-400 text-slate-950"
                  : "bg-white/10 text-slate-300 hover:bg-white/20"
              }`}
            >
              <Sparkles size={12} />
              <span>2 Ảnh (Thẳng + Nghiêng)</span>
            </button>
            <button
              type="button"
              disabled={isCapturing || Boolean(pendingFrontResult)}
              onClick={() => {
                setCaptureMode("video");
                setDualViewEnabled(false);
                setPoseStep("front");
              }}
              className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-[11px] font-black transition-all cursor-pointer ${
                captureMode === "video"
                  ? "bg-blue-500 text-white"
                  : "bg-white/10 text-slate-300 hover:bg-white/20"
              }`}
            >
              <Video size={12} />
              <span>Quay 3s</span>
            </button>
          </div>
        )}

        {/* Main Action Row: Flash | Timer | SHUTTER | Switch Cam */}
        <div className="flex items-center justify-between max-w-md mx-auto">
          <button
            type="button"
            onClick={() => setFlashOn((v) => !v)}
            className={`flex flex-col items-center gap-1 px-2.5 py-1.5 rounded-xl text-[10px] font-bold transition-colors cursor-pointer ${
              flashOn ? "text-amber-300 bg-amber-500/20" : "text-slate-300 hover:bg-white/10"
            }`}
          >
            {flashOn ? <Zap size={18} /> : <ZapOff size={18} />}
            <span>{flashOn ? (hasHardwareTorch ? "Flash Bật" : "Sáng MH") : "Flash Tắt"}</span>
          </button>

          <button
            type="button"
            onClick={() => setTimerSec((t) => (t === 0 ? 3 : t === 3 ? 5 : 0))}
            className="flex flex-col items-center gap-1 px-2.5 py-1.5 rounded-xl text-[10px] font-bold text-slate-200 hover:bg-white/10 transition-colors cursor-pointer"
          >
            <Timer size={18} />
            <span>{timerSec === 0 ? "Chụp ngay" : `Hẹn ${timerSec}s`}</span>
          </button>

          {/* Shutter Button */}
          <button
            id="fv3d-cam-shutter-btn"
            type="button"
            disabled={isStarting || isCapturing || Boolean(cameraError) || countdown !== null}
            onClick={handleTrigger}
            className={`w-16 h-16 rounded-full p-1 border-4 transition-all active:scale-95 cursor-pointer disabled:opacity-40 ${
              captureMode === "video" ? "border-blue-400" : "border-white"
            }`}
            aria-label={captureMode === "video" ? "Bắt đầu quay 3 giây" : "Chụp ảnh"}
          >
            <div
              className={`w-full h-full rounded-full flex items-center justify-center ${
                captureMode === "video" ? "bg-blue-500" : "bg-white"
              }`}
            >
              {isCapturing ? (
                <Loader2 size={24} className="animate-spin text-slate-900" />
              ) : captureMode === "video" ? (
                <Video size={22} className="text-white" />
              ) : (
                <Camera size={22} className="text-slate-950" />
              )}
            </div>
          </button>

          <button
            type="button"
            disabled={isCapturing}
            onClick={() => setFacingMode((m) => (m === "environment" ? "user" : "environment"))}
            className="flex flex-col items-center gap-1 px-2.5 py-1.5 rounded-xl text-[10px] font-bold text-slate-200 hover:bg-white/10 transition-colors cursor-pointer"
          >
            <SwitchCamera size={18} />
            <span>{facingMode === "environment" ? "Cam Sau" : "Cam Trước"}</span>
          </button>

          <div className="w-10 text-center text-[10px] font-bold text-emerald-400 leading-tight">
            RAM<br />Only
          </div>
        </div>
      </div>
    </div>
  );
};
