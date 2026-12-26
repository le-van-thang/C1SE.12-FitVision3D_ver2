// ============================================================
// PHOTO UPLOAD CAPTURE STUDIO
// Replaces laptop webcam with high-resolution mobile photo upload
// Single-View 3D Body Mesh Recovery (SMPLer-X / ISO 8559)
// ============================================================
import React, { useState, useRef, useEffect } from "react";
import { useI18n } from "../../i18n";
import { consumePendingStudioPhoto } from "../../utils/bodyProfileStorage";
import {
  UploadCloud,
  CheckCircle2,
  Trash2,
  Sparkles,
  ChevronDown,
  ChevronUp,
  User,
  Scale,
  Ruler,
  HelpCircle,
  FileImage,
  Camera,
  Globe2,
  EyeOff,
  Eye,
  ShieldCheck,
  Video,
} from "lucide-react";
import { ZeroStorageCameraModal, type ZeroStorageCaptureResult } from "./ZeroStorageCameraModal";

export type BodyRegionProfile = "vn_asia" | "international";

export interface PhotoUploadCaptureProps {
  onScan: (params: {
    frontFile: File | Blob;
    sideFile?: File | Blob;
    height_cm?: number;
    weight_kg?: number;
    gender: "male" | "female" | "neutral";
    region?: BodyRegionProfile;
  }) => void;
  isProcessing: boolean;
  requireBiometrics?: boolean;
  initialHeight?: number;
  initialWeight?: number;
  initialGender?: "male" | "female" | "neutral";
  initialRegion?: BodyRegionProfile;
}

export const PhotoUploadCapture: React.FC<PhotoUploadCaptureProps> = ({
  onScan,
  isProcessing,
  requireBiometrics = false,
  initialHeight,
  initialWeight,
  initialGender = "male",
  initialRegion = "vn_asia",
}) => {
  const { t } = useI18n();
  const [frontImage, setFrontImage] = useState<{ file: File | Blob; url: string; name: string } | null>(null);
  const [sideImage, setSideImage] = useState<{ file: File | Blob; url: string; name: string } | null>(null);
  const [photoCountMode, setPhotoCountMode] = useState<"single" | "dual">("single");
  // Luôn để trống 2 ô nhập tay (không tự điền ngược số đo ước lượng của lần quét trước)
  const [height, setHeight] = useState<string>("");
  const [weight, setWeight] = useState<string>("");
  const [gender, setGender] = useState<"male" | "female" | "neutral">(initialGender);
  const [region, setRegion] = useState<BodyRegionProfile>(initialRegion);
  const [cameraOpen, setCameraOpen] = useState<boolean>(false);
  const [cameraSinglePose, setCameraSinglePose] = useState<"front" | "side" | undefined>(undefined);
  const [privacyHidePreview, setPrivacyHidePreview] = useState<boolean>(true);
  const [captureMeta, setCaptureMeta] = useState<string | null>(null);
  const [showGuide, setShowGuide] = useState<boolean>(false);
  const [dragActive, setDragActive] = useState<boolean>(false);
  void initialHeight;
  void initialWeight;

  // If user jumped from 3D Fitting Room with a personal photo, load it directly into scan frame
  useEffect(() => {
    const pending = consumePendingStudioPhoto();
    if (!pending?.dataUrl) return;
    fetch(pending.dataUrl)
      .then((res) => res.blob())
      .then((blob) => {
        setFrontImage({
          file: blob,
          url: pending.dataUrl,
          name: pending.name,
        });
      })
      .catch(() => {
        // ignore invalid dataUrl
      });
  }, []);

  const handleHeightChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    let val = e.target.value;
    // Cho phép người dùng xóa trắng trường input để gõ lại từ đầu (không bị nhảy về số 0)
    if (val === '') {
      setHeight('');
      return;
    }
    // Xóa số 0 thừa ở đầu nếu gõ số mới (ví dụ "02" -> "2", "0172" -> "172")
    if (/^0+[1-9]/.test(val)) {
      val = val.replace(/^0+/, '');
    }
    setHeight(val);
  };

  const handleHeightBlur = () => {
    if (!height.trim()) return;
    const num = parseFloat(height);
    if (isNaN(num) || num <= 0) {
      setHeight('');
    } else {
      setHeight(String(num));
    }
  };

  const handleWeightChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    let val = e.target.value;
    if (val === '') {
      setWeight('');
      return;
    }
    if (/^0+[1-9]/.test(val)) {
      val = val.replace(/^0+/, '');
    }
    setWeight(val);
  };

  const handleWeightBlur = () => {
    if (!weight.trim()) return;
    const num = parseFloat(weight);
    if (isNaN(num) || num <= 0) {
      setWeight('');
    } else {
      setWeight(String(num));
    }
  };

  const frontInputRef = useRef<HTMLInputElement>(null);
  const sideInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    return () => {
      if (frontImage?.url && frontImage.url.startsWith("blob:")) {
        URL.revokeObjectURL(frontImage.url);
      }
    };
  }, [frontImage?.url]);

  useEffect(() => {
    return () => {
      if (sideImage?.url && sideImage.url.startsWith("blob:")) {
        URL.revokeObjectURL(sideImage.url);
      }
    };
  }, [sideImage?.url]);

  const handleSideFile = (file: File) => {
    if (!file.type.startsWith("image/")) return;
    const url = URL.createObjectURL(file);
    setSideImage((prev) => {
      if (prev?.url && prev.url.startsWith("blob:")) {
        URL.revokeObjectURL(prev.url);
      }
      return { file, url, name: file.name };
    });
  };

  const handleFrontFile = (file: File) => {
    if (!file.type.startsWith("image/")) return;
    const url = URL.createObjectURL(file);
    setCaptureMeta(null);
    setFrontImage((prev) => {
      if (prev?.url && prev.url.startsWith("blob:")) {
        URL.revokeObjectURL(prev.url);
      }
      return { file, url, name: file.name };
    });
  };

  const handleZeroStorageCapture = (result: ZeroStorageCaptureResult) => {
    const wasSideOnly = cameraSinglePose === "side";
    setCameraOpen(false);
    setCameraSinglePose(undefined);
    setPrivacyHidePreview(result.privacyShieldUsed || privacyHidePreview);

    // Trường hợp người dùng mở camera chỉ để bổ sung Ảnh Nghiêng 90°
    if (wasSideOnly) {
      const sideUrl = result.previewUrl ?? URL.createObjectURL(result.blob);
      setSideImage((prev) => {
        if (prev?.url && prev.url.startsWith("blob:")) {
          URL.revokeObjectURL(prev.url);
        }
        return { file: result.blob, url: sideUrl, name: "ram_side_90deg.jpg" };
      });
      return;
    }

    const url = result.previewUrl ?? URL.createObjectURL(result.blob);
    const modeLabel = result.sideBlob
      ? "Chụp 2 góc (Thẳng + Nghiêng 90°)"
      : result.mode === "video_best_frame"
      ? "Quay 3s · Khung nét nhất"
      : "Chụp HD trực tiếp";
    setCaptureMeta(
      `${modeLabel} · Nét ${result.quality.overallScore}/100${result.enhanced ? " · Đã làm nét AI" : ""}`
    );
    setFrontImage((prev) => {
      if (prev?.url && prev.url.startsWith("blob:")) {
        URL.revokeObjectURL(prev.url);
      }
      return {
        file: result.blob,
        url,
        name: result.mode === "video_best_frame" ? "ram_video_best_frame.jpg" : "ram_hd_capture.jpg",
      };
    });

    if (result.sideBlob) {
      setPhotoCountMode("dual");
      const sideUrl = result.sidePreviewUrl ?? URL.createObjectURL(result.sideBlob);
      setSideImage((prev) => {
        if (prev?.url && prev.url.startsWith("blob:")) {
          URL.revokeObjectURL(prev.url);
        }
        return { file: result.sideBlob!, url: sideUrl, name: "ram_side_90deg.jpg" };
      });
    }

    // Tự động kích hoạt đo 3D 1 chạm ngay trên RAM (không cần bấm thêm nếu không bắt buộc nhập H/W)
    const parsedH = height.trim() ? parseFloat(height) : undefined;
    const parsedW = weight.trim() ? parseFloat(weight) : undefined;
    const validH =
      parsedH !== undefined && Number.isFinite(parsedH) && parsedH >= 100 && parsedH <= 250
        ? parsedH
        : undefined;
    const validW =
      parsedW !== undefined && Number.isFinite(parsedW) && parsedW >= 30 && parsedW <= 250
        ? parsedW
        : undefined;
    if (!requireBiometrics || (validH !== undefined && validW !== undefined)) {
      onScan({
        frontFile: result.blob,
        sideFile: result.sideBlob,
        height_cm: validH,
        weight_kg: validW,
        gender,
        region,
      });
    }
  };

  const [validationError, setValidationError] = useState<string | null>(null);

  const handleStartScan = () => {
    if (!frontImage) return;
    setValidationError(null);
    let finalHeight: number | undefined = height.trim() ? parseFloat(height) : undefined;
    if (finalHeight !== undefined) {
      if (!Number.isFinite(finalHeight) || finalHeight <= 0) {
        setValidationError(t('cameraW3.heightRangeError'));
        return;
      }
      if (finalHeight > 0 && finalHeight < 3.0) {
        finalHeight = Math.round(finalHeight * 100 * 10) / 10;
        setHeight(String(finalHeight));
      }
      if (finalHeight < 100 || finalHeight > 250) {
        setValidationError(t('cameraW3.heightRangeError'));
        return;
      }
    }

    const finalWeight: number | undefined = weight.trim() ? parseFloat(weight) : undefined;
    if (finalWeight !== undefined) {
      if (!Number.isFinite(finalWeight) || finalWeight < 30 || finalWeight > 250) {
        setValidationError(t('cameraW3.weightRangeError'));
        return;
      }
    }

    if (requireBiometrics && (finalHeight === undefined || finalWeight === undefined)) {
      setValidationError(
        t(
          'cap.biometricsRequiredError',
          'Chế độ Thuật toán ISO 8559-1 yêu cầu nhập đầy đủ Chiều cao và Cân nặng để tính số đo chính xác.'
        )
      );
      return;
    }

    onScan({
      frontFile: frontImage.file,
      sideFile: sideImage?.file,
      height_cm: finalHeight,
      weight_kg: finalWeight,
      gender,
      region,
    });
  };

  return (
    <div className="photo-upload-studio" style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
      {validationError && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold">
          {validationError}
        </div>
      )}
      {/* Upload & Direct Zero-Storage Camera Zone */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <label className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
            <FileImage size={15} className="text-blue-600" />
            <span>{t("cap.frontLabel", "Ảnh toàn thân chính diện (A-Pose)")}</span>
            <span className="text-rose-500 font-black">*</span>
          </label>
          <button
            type="button"
            onClick={() => setPrivacyHidePreview((v) => !v)}
            className={`inline-flex items-center gap-1 text-[10px] font-bold px-2.5 py-1 rounded-full border transition-all cursor-pointer ${
              privacyHidePreview
                ? "bg-indigo-50 text-indigo-800 border-indigo-300"
                : "bg-slate-100 text-slate-600 border-slate-300"
            }`}
            title="Ẩn khuôn mặt & ảnh trên màn hình khi đo ở nơi công cộng / trung tâm thương mại"
          >
            {privacyHidePreview ? <EyeOff size={11} /> : <Eye size={11} />}
            <span>{privacyHidePreview ? "Đang ẩn ảnh trên MH" : "Đang hiện ảnh"}</span>
          </button>
        </div>

        {/* Thanh chuyển chế độ 1 Ảnh / 2 Ảnh (Thẳng + Nghiêng 90°) — Luôn rõ ràng ngay từ đầu trên mọi điện thoại */}
        <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-100 border border-slate-300/80">
          <button
            type="button"
            disabled={isProcessing}
            onClick={() => setPhotoCountMode("single")}
            className={`py-2 px-2 rounded-lg text-[11px] font-black transition-all cursor-pointer ${
              photoCountMode === "single"
                ? "bg-white text-slate-900 shadow-xs border border-slate-200"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            1 Ảnh (Nhanh)
          </button>
          <button
            type="button"
            disabled={isProcessing}
            onClick={() => setPhotoCountMode("dual")}
            className={`py-2 px-2 rounded-lg text-[11px] font-black transition-all cursor-pointer flex items-center justify-center gap-1 ${
              photoCountMode === "dual"
                ? "bg-blue-600 text-white shadow-xs"
                : "text-slate-700 hover:text-slate-950"
            }`}
          >
            <span>2 Ảnh (Thẳng + Nghiêng)</span>
          </button>
        </div>

        {/* Direct In-App Zero-Storage Camera Trigger (Chụp HD / 2 Góc / Quay 3s — Không lưu vào máy) */}
        <button
          type="button"
          disabled={isProcessing}
          onClick={() => {
            setCameraSinglePose(undefined);
            setCameraOpen(true);
          }}
          className="w-full py-2.5 px-3.5 rounded-2xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white text-xs font-black flex items-center justify-center gap-2 shadow-sm transition-all active:scale-[0.99] cursor-pointer disabled:opacity-50"
        >
          <Camera size={15} />
          <Video size={14} className="opacity-90" />
          <span>{t("cap.openDirectCam", "Chụp / Quay Trực Tiếp (0 KB Lưu Máy)")}</span>
        </button>

        {frontImage ? (
          <div className="space-y-2">
          <div className="relative rounded-2xl overflow-hidden border-2 border-slate-300 bg-slate-100 h-56 sm:h-60 flex items-center justify-center shadow-xs">
            {privacyHidePreview ? (
              <div className="w-full h-full bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900 text-white flex flex-col items-center justify-center p-5 text-center gap-2.5">
                <div className="w-12 h-12 rounded-2xl bg-indigo-500/20 border border-indigo-400/40 flex items-center justify-center text-indigo-300">
                  <ShieldCheck size={24} />
                </div>
                <div className="space-y-1">
                  <p className="text-xs sm:text-sm font-black text-white">
                    Ảnh đang xử lý kín trên RAM · Đã ẩn hiển thị
                  </p>
                  <p className="text-[11px] text-indigo-200/90 max-w-[260px] leading-snug">
                    Chế độ Riêng tư nơi công cộng đang bật — người xung quanh không thấy mặt hay ảnh của bạn.
                  </p>
                </div>
                {captureMeta && (
                  <span className="text-[10px] font-mono font-bold px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-400/30">
                    {captureMeta}
                  </span>
                )}
              </div>
            ) : (
              <img
                src={frontImage.url}
                alt="Front A-Pose Preview"
                className="max-h-full max-w-full object-contain"
              />
            )}
            <div className="absolute bottom-0 inset-x-0 bg-gradient-to-t from-slate-900/95 via-slate-900/60 to-transparent p-2.5 sm:p-3 flex justify-between items-center gap-2 text-white">
              <span className="text-[11px] font-mono font-bold truncate max-w-[110px] sm:max-w-[140px]">
                {privacyHidePreview ? "RAM_PROTECTED" : frontImage.name}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setPrivacyHidePreview((v) => !v)}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/20 hover:bg-white/30 text-white text-[11px] font-bold cursor-pointer transition-colors"
                >
                  {privacyHidePreview ? <Eye size={12} /> : <EyeOff size={12} />}
                  <span>{privacyHidePreview ? "Xem" : "Ẩn"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => frontInputRef.current?.click()}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/20 hover:bg-white/30 text-white text-[11px] font-bold cursor-pointer transition-colors"
                >
                  <UploadCloud size={12} />
                  <span>{t("cap.changePhoto", "Đổi ảnh")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFrontImage(null);
                    setSideImage(null);
                    setCaptureMeta(null);
                    setHeight("");
                    setWeight("");
                    setValidationError(null);
                  }}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-500 hover:bg-rose-600 text-white text-[11px] font-bold cursor-pointer transition-colors"
                >
                  <Trash2 size={12} />
                </button>
              </div>
              <input
                ref={frontInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => e.target.files?.[0] && handleFrontFile(e.target.files[0])}
              />
            </div>
            <div className="absolute top-2 left-2 bg-emerald-600 text-white px-2.5 py-0.5 rounded-full text-[11px] font-bold flex items-center gap-1 shadow-sm">
              <CheckCircle2 size={12} />
              <span>{t("cap.photoVerified", "Ảnh hợp lệ")}</span>
            </div>
          </div>

          {/* Thẻ Ảnh Góc Nghiêng 90° (hiển thị rõ nét khi ở chế độ 2 Ảnh hoặc khi đã có ảnh nghiêng) */}
          {(photoCountMode === "dual" || sideImage) && (
            <div className="rounded-2xl border-2 border-blue-500/80 bg-blue-50/70 p-3 space-y-2.5 shadow-xs">
              <input
                ref={sideInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => e.target.files?.[0] && handleSideFile(e.target.files[0])}
              />
              {sideImage ? (
                <div className="flex items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {privacyHidePreview ? (
                      <div className="w-10 h-10 rounded-xl bg-indigo-950 text-indigo-300 flex items-center justify-center shrink-0 border border-indigo-400/40">
                        <ShieldCheck size={18} />
                      </div>
                    ) : (
                      <img
                        src={sideImage.url}
                        alt="Side 90deg Preview"
                        className="w-10 h-10 rounded-xl object-cover border-2 border-emerald-400 shrink-0"
                      />
                    )}
                    <div className="min-w-0">
                      <p className="text-xs font-black text-emerald-800">
                        ✓ Đã có ảnh góc nghiêng 90°
                      </p>
                      <p className="text-[11px] text-slate-600">
                        Đo chính xác độ dày ngực, eo &amp; bụng
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => sideInputRef.current?.click()}
                      className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 text-[11px] font-bold text-slate-800 hover:bg-slate-100 cursor-pointer"
                    >
                      Đổi
                    </button>
                    <button
                      type="button"
                      onClick={() => setSideImage(null)}
                      className="p-1.5 rounded-lg bg-rose-500 text-white hover:bg-rose-600 cursor-pointer"
                      aria-label="Xóa ảnh nghiêng"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-black text-slate-900">
                      Bước 2: Ảnh góc nghiêng 90°
                    </p>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 border border-blue-300">
                      Tùy chọn · Chuẩn eo
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-600 leading-snug">
                    Xoay ngang 90°, <strong>khép gọn 2 tay dọc thân</strong> (không giơ tay chữ A) để AI đo sát độ dày eo &amp; bụng.
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={isProcessing}
                      onClick={() => {
                        setCameraSinglePose("side");
                        setCameraOpen(true);
                      }}
                      className="py-2 px-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-black flex items-center justify-center gap-1.5 shadow-xs cursor-pointer"
                    >
                      <Camera size={14} />
                      <span>Chụp nghiêng 90°</span>
                    </button>
                    <button
                      type="button"
                      disabled={isProcessing}
                      onClick={() => sideInputRef.current?.click()}
                      className="py-2 px-3 rounded-xl bg-white hover:bg-slate-50 border-2 border-slate-300 text-slate-800 text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <UploadCloud size={14} />
                      <span>Chọn từ máy</span>
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
        ) : (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragActive(false);
              if (e.dataTransfer.files?.[0]) handleFrontFile(e.dataTransfer.files[0]);
            }}
            onClick={() => frontInputRef.current?.click()}
            className={`border-2 border-dashed rounded-2xl p-7 text-center cursor-pointer transition-all shadow-xs ${
              dragActive
                ? 'border-blue-600 bg-blue-50/70 scale-[1.01]'
                : 'border-slate-300 hover:border-blue-500 bg-slate-50 hover:bg-blue-50/40'
            }`}
          >
            <input
              ref={frontInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => e.target.files?.[0] && handleFrontFile(e.target.files[0])}
            />
            <div className="w-12 h-12 rounded-2xl bg-blue-100 text-blue-600 flex items-center justify-center mx-auto mb-3 shadow-xs">
              <UploadCloud size={24} />
            </div>
            <p className="text-xs sm:text-sm font-black text-slate-900 mb-1">
              {t("cap.uploadPrompt", "Chọn hoặc kéo thả ảnh chụp toàn thân")}
            </p>
            <p className="text-[11px] text-slate-500 font-medium">
              {photoCountMode === "dual"
                ? "Bước 1: Chọn ảnh chính diện A-Pose • Bước 2: Thêm ảnh nghiêng 90° bên dưới"
                : t("cap.uploadSub", "1 ảnh dáng chữ A nhìn thẳng • Tự động trích xuất số đo 3D")}
            </p>
          </div>
        )}

        {/* Khi người dùng chọn tab "2 Ảnh" nhưng chưa tải ảnh chính diện -> vẫn hiện sẵn ô Bước 2 rõ ràng! */}
        {!frontImage && photoCountMode === "dual" && (
          <div className="rounded-2xl border-2 border-dashed border-blue-400 bg-blue-50/60 p-3.5 space-y-2">
            <input
              ref={sideInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => e.target.files?.[0] && handleSideFile(e.target.files[0])}
            />
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-black text-slate-900">
                Bước 2: Ảnh góc nghiêng 90°
              </p>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 border border-blue-300">
                {sideImage ? "✓ Đã chọn" : "Tùy chọn · Chuẩn eo"}
              </span>
            </div>
            <p className="text-[11px] text-slate-600 leading-snug">
              Xoay ngang 90°, <strong>khép gọn 2 tay dọc thân</strong> (không giơ tay chữ A).
            </p>
            {sideImage ? (
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-emerald-700 truncate">
                  ✓ {privacyHidePreview ? "RAM_SIDE_PROTECTED" : sideImage.name}
                </span>
                <button
                  type="button"
                  onClick={() => setSideImage(null)}
                  className="px-2 py-1 rounded-lg bg-rose-500 text-white text-[10px] font-bold cursor-pointer"
                >
                  Xóa
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={isProcessing}
                  onClick={() => {
                    setCameraSinglePose("side");
                    setCameraOpen(true);
                  }}
                  className="py-2 px-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Camera size={14} />
                  <span>Chụp nghiêng 90°</span>
                </button>
                <button
                  type="button"
                  disabled={isProcessing}
                  onClick={() => sideInputRef.current?.click()}
                  className="py-2 px-3 rounded-xl bg-white hover:bg-slate-50 border-2 border-slate-300 text-slate-800 text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <UploadCloud size={14} />
                  <span>Chọn từ máy</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Biometric Calibration Inputs */}
      <div className="rounded-2xl border-2 border-slate-200 bg-slate-50/90 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <span className="text-[11px] font-black uppercase tracking-wider text-slate-800">
            {t("cap.calibTitle", "THÔNG SỐ HIỆU CHUẨN NHÂN TRẮC HỌC")}
          </span>
          {!height || !weight ? (
            <span
              className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                requireBiometrics
                  ? "bg-rose-100 text-rose-800 border-rose-300"
                  : "bg-amber-100 text-amber-800 border-amber-300"
              }`}
            >
              {requireBiometrics
                ? t("cap.requiredAlgorithm", "Bắt buộc · Thuật toán ISO")
                : t("cap.optionalRecommended", "Khuyên nhập · Không bắt buộc")}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300">
              <CheckCircle2 size={11} />
              <span>{t("cap.calibReady", "Đã hiệu chuẩn")}</span>
            </span>
          )}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="text-xs font-bold text-slate-700 flex items-center gap-1.5 mb-1.5">
              <Ruler size={14} className="text-blue-600" />
              <span>{t("cap.heightLabel", "Chiều cao (cm)")}</span>
            </label>
            <input
              type="number"
              inputMode="decimal"
              step="0.1"
              min={100}
              max={250}
              placeholder={t('cameraW3.heightPlaceholder')}
              value={height}
              onChange={handleHeightChange}
              onBlur={handleHeightBlur}
              className={`w-full border-2 focus:border-blue-600 focus:bg-white rounded-xl px-3 py-2 text-sm font-black font-mono text-slate-900 outline-none transition-all shadow-2xs ${
                !height ? "bg-amber-50/50 border-amber-300" : "bg-white border-slate-300"
              }`}
            />
          </div>
          <div>
            <label className="text-xs font-bold text-slate-700 flex items-center gap-1.5 mb-1.5">
              <Scale size={14} className="text-blue-600" />
              <span>{t("cap.weightLabel", "Cân nặng (kg)")}</span>
            </label>
            <input
              type="number"
              inputMode="decimal"
              step="0.1"
              min={30}
              max={250}
              placeholder={t('cameraW3.weightPlaceholder')}
              value={weight}
              onChange={handleWeightChange}
              onBlur={handleWeightBlur}
              className={`w-full border-2 focus:border-blue-600 focus:bg-white rounded-xl px-3 py-2 text-sm font-black font-mono text-slate-900 outline-none transition-all shadow-2xs ${
                !weight ? "bg-amber-50/50 border-amber-300" : "bg-white border-slate-300"
              }`}
            />
          </div>
        </div>
        {(!height || !weight) && (
          <p
            className={`text-[11px] leading-snug rounded-xl px-2.5 py-1.5 font-medium border ${
              requireBiometrics
                ? "text-rose-800 bg-rose-50 border-rose-200"
                : "text-amber-800 bg-amber-50 border-amber-200"
            }`}
          >
            {requireBiometrics
              ? t(
                  "cap.calibRequiredNudge",
                  "Chế độ Thuật toán ISO 8559-1 đang bật (không dùng mô hình ảnh 3D): vui lòng nhập Chiều cao & Cân nặng thực tế để tính số đo."
                )
              : t(
                  "cap.calibNudge",
                  "Gợi ý: Nhập chiều cao & cân nặng để mô hình AI hiệu chuẩn tỷ lệ chuẩn xác nhất (có thể bỏ trống nếu dùng mô hình AI 3D)."
                )}
          </p>
        )}

        <div>
          <label className="text-xs font-bold text-slate-700 flex items-center gap-1.5 mb-1.5">
            <User size={14} className="text-blue-600" />
            <span>{t("cap.genderLabel", "Giới tính")}</span>
          </label>
          <div className="grid grid-cols-3 gap-2">
            {(["male", "female", "neutral"] as const).map((g) => {
              const label = g === "male" ? t("cap.male", "Nam") : g === "female" ? t("cap.female", "Nữ") : t("cap.unisex", "Khác");
              const isSel = gender === g;
              return (
                <button
                  key={g}
                  type="button"
                  onClick={() => setGender(g)}
                  className={`py-2 px-2 rounded-xl text-xs font-black transition-all cursor-pointer ${
                    isSel
                      ? 'bg-blue-600 text-white shadow-xs border-2 border-blue-600'
                      : 'bg-white text-slate-700 hover:bg-slate-100 border-2 border-slate-300'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Hệ thể trạng / Khu vực: tách bạch VN/Châu Á (AnthCalibNet) vs Âu-Mỹ/Quốc tế (SMPLer-X gốc) */}
        <div>
          <label className="text-xs font-bold text-slate-700 flex items-center gap-1.5 mb-1.5">
            <Globe2 size={14} className="text-blue-600" />
            <span>{t("cap.regionLabel", "Hệ thể trạng / Khu vực")}</span>
          </label>
          <div className="grid grid-cols-2 gap-2">
            {(
              [
                { id: "vn_asia", title: t("cap.regionVnAsia", "Việt Nam / Châu Á"), sub: "AnthCalibNet AI" },
                { id: "international", title: t("cap.regionIntl", "Âu – Mỹ / Quốc tế"), sub: "SMPLer-X gốc" },
              ] as const
            ).map((item) => {
              const isSel = region === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setRegion(item.id)}
                  className={`py-2 px-2.5 rounded-xl text-left transition-all cursor-pointer ${
                    isSel
                      ? "bg-blue-600 text-white shadow-xs border-2 border-blue-600"
                      : "bg-white text-slate-700 hover:bg-slate-100 border-2 border-slate-300"
                  }`}
                >
                  <div className="text-xs font-black leading-tight">{item.title}</div>
                  <div className={`text-[10px] font-medium mt-0.5 ${isSel ? "text-blue-100" : "text-slate-500"}`}>
                    {item.sub}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Guide Accordion */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden shadow-2xs">
        <button
          type="button"
          onClick={() => setShowGuide(!showGuide)}
          className="w-full px-3.5 py-2.5 bg-slate-50 hover:bg-slate-100 flex items-center justify-between text-xs font-bold text-slate-700 cursor-pointer transition-colors"
        >
          <span className="flex items-center gap-2">
            <HelpCircle size={14} className="text-blue-600" />
            <span>{t("cap.guideTitle", "Hướng dẫn chụp ảnh chuẩn A-Pose")}</span>
          </span>
          {showGuide ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
        </button>
        {showGuide && (
          <div className="p-3.5 text-xs text-slate-600 leading-relaxed border-t border-slate-100">
            <ul className="list-disc pl-4 space-y-1">
              <li>{t("cap.guidePhotos", "Đứng cách camera 2-2.5m, chụp toàn thân từ đầu đến chân.")}</li>
              <li>{t("cap.guideDist", "Giữ điện thoại thẳng đứng ngang tầm ngực.")}</li>
              <li>{t("cap.guidePose", "Tạo dáng chữ A: hai chân rộng bằng vai, hai tay chếch 30-45 độ.")}</li>
              <li>{t("cap.guideWear", "Mặc trang phục ôm sát gọn gàng để trích xuất số đo chính xác nhất.")}</li>
            </ul>
          </div>
        )}
      </div>

      {/* Scan CTA Trigger */}
      <button
        type="button"
        disabled={isProcessing}
        onClick={frontImage ? handleStartScan : () => frontInputRef.current?.click()}
        className={`w-full py-3 px-4 rounded-xl text-xs sm:text-sm font-bold shadow-sm flex items-center justify-center gap-2 cursor-pointer transition-all active:scale-98 ${
          isProcessing
            ? 'bg-slate-200 text-slate-500 border border-slate-300 cursor-not-allowed'
            : frontImage
            ? 'bg-blue-600 hover:bg-blue-700 text-white border border-blue-700 shadow-blue-600/20'
            : 'bg-slate-900 hover:bg-slate-800 text-white border border-slate-900'
        }`}
      >
        {isProcessing ? (
          <>
            <div
              style={{
                width: "16px",
                height: "16px",
                border: "2.5px solid #64748b",
                borderTopColor: "transparent",
                borderRadius: "50%",
                animation: "spin 0.8s linear infinite",
              }}
            />
            <span>{t("cap.scanningBtn")}</span>
          </>
        ) : frontImage ? (
          <>
            <Sparkles size={16} className="text-amber-300" />
            <span>{t("cap.scanBtn")}</span>
          </>
        ) : (
          <>
            <Camera size={16} className="text-blue-300" />
            <span>{t("cap.selectRealPhoto", "Chọn Ảnh Toàn Thân Để Đo 3D")}</span>
          </>
        )}
      </button>

      <ZeroStorageCameraModal
        isOpen={cameraOpen}
        onClose={() => {
          setCameraOpen(false);
          setCameraSinglePose(undefined);
        }}
        onCaptureComplete={handleZeroStorageCapture}
        singlePoseMode={cameraSinglePose}
      />
    </div>
  );
};

export default PhotoUploadCapture;
