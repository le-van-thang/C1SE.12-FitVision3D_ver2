// ==============================================================================
// ImportGarmentPanel.tsx — Dán Link Shopee / Lazada / TikTok Shop / Web hoặc
// Tải / Dán Ảnh Đồ Bất Kỳ -> tự phân tích loại đồ, form áo, màu chủ đạo &
// đưa thẳng vào Phòng Thử Đồ 3D / 2D AI (tách riêng chuẩn Nam / Nữ).
// ==============================================================================

import React, { useState, useRef, useEffect } from 'react';
import {
  Link2,
  UploadCloud,
  Sparkles,
  Check,
  Palette,
  Shirt,
  X,
  ClipboardPaste,
} from 'lucide-react';
import {
  parseExternalProductUrl,
  extractDominantColorFromDataUrl,
  classifyHexColor,
  QUICK_GARMENT_COLORS,
  type GarmentFitStyle,
  type ParsedProductUrlInfo,
} from './studioCatalog';

export interface ImportedCustomGarment {
  key: string;
  shopName: string;
  name: string;
  garment3dType: 'top' | 'bottom' | 'full';
  genderTarget: 'male' | 'female';
  fitStyle: GarmentFitStyle;
  colorHex: string;
  colorName: string;
  img: string;
  thumb: string;
  fabric: string;
  sourceUrl?: string;
}

interface ImportGarmentPanelProps {
  defaultGender: 'male' | 'female';
  onImportComplete: (item: ImportedCustomGarment) => void;
  onClose?: () => void;
}

export const ImportGarmentPanel: React.FC<ImportGarmentPanelProps> = ({
  defaultGender,
  onImportComplete,
  onClose,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [urlInput, setUrlInput] = useState('');
  const [parsedInfo, setParsedInfo] = useState<ParsedProductUrlInfo | null>(null);
  const [productName, setProductName] = useState('');
  const [garmentType, setGarmentType] = useState<'top' | 'bottom' | 'full'>('top');
  const [genderTarget, setGenderTarget] = useState<'male' | 'female'>(defaultGender);
  const [fitStyle, setFitStyle] = useState<GarmentFitStyle>('regular');
  const [colorHex, setColorHex] = useState('#1E3A5F');
  const [imageDataUrl, setImageDataUrl] = useState<string>('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Sync gender when user toggles Nam/Nữ outside
  useEffect(() => {
    setGenderTarget(defaultGender);
  }, [defaultGender]);

  // Support Ctrl+V pasting product screenshots directly from Shopee/Lazada/TikTok!
  useEffect(() => {
    const handlePaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (let i = 0; i < items.length; i++) {
        if (items[i].type.startsWith('image/')) {
          const blob = items[i].getAsFile();
          if (blob) {
            void loadImageFile(blob);
            e.preventDefault();
          }
          break;
        }
      }
    };
    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, []);

  const loadImageFile = async (file: File) => {
    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = String(reader.result || '');
      if (!dataUrl) return;
      setImageDataUrl(dataUrl);
      const dominant = await extractDominantColorFromDataUrl(dataUrl);
      setColorHex(dominant);
      if (!productName.trim()) {
        const cleanName = file.name.replace(/\.[^/.]+$/, '').replace(/[-_]+/g, ' ').trim();
        setProductName(cleanName && cleanName.length > 2 ? cleanName : 'Sản phẩm tự tải lên');
      }
      setStatusMsg('✓ Đã nhận ảnh & tự động tách màu chủ đạo!');
    };
    reader.readAsDataURL(file);
  };

  const handleAnalyzeUrl = () => {
    const trimmed = urlInput.trim();
    if (!trimmed) {
      setStatusMsg('Vui lòng dán link Shopee, Lazada, TikTok Shop hoặc link ảnh sản phẩm.');
      return;
    }
    const info = parseExternalProductUrl(trimmed);
    setParsedInfo(info);
    setProductName(info.inferredName);
    setGarmentType(info.inferredType);
    setFitStyle(info.inferredFitStyle);
    if (info.inferredGender) {
      setGenderTarget(info.inferredGender);
    }
    if (info.isDirectImageUrl) {
      setImageDataUrl(trimmed);
      setStatusMsg('✓ Đã nhận diện link ảnh trực tiếp! Bạn có thể bấm Mặc Thử Ngay.');
    } else if (info.needsScreenshotHint) {
      setStatusMsg(
        `✓ Đã đọc thông tin từ ${info.platform}. Vì ${info.platform} chặn bot tải ảnh tự động, bạn chỉ cần chọn ảnh hoặc dán ảnh chụp màn hình (Ctrl+V) bên dưới!`
      );
    } else {
      setStatusMsg('✓ Đã đọc thông tin sản phẩm. Chọn thêm ảnh sản phẩm bên dưới để mặc thử chuẩn nhất.');
    }
  };

  const colorAdvice = classifyHexColor(colorHex);

  const handleSubmit = () => {
    const finalName = productName.trim() || 'Trang phục nhập từ Link / Ảnh';
    // Fallback neutral preview if user only pasted a URL without uploading screenshot yet
    const fallbackThumb =
      genderTarget === 'female'
        ? garmentType === 'full'
          ? 'https://images.unsplash.com/photo-1595777457583-95e059d581b8?auto=format&fit=crop&w=600&q=80'
          : garmentType === 'bottom'
            ? 'https://images.unsplash.com/photo-1541099649105-f69ad21f3246?auto=format&fit=crop&w=600&q=80'
            : 'https://images.unsplash.com/photo-1564257631407-4deb1f99d992?auto=format&fit=crop&w=600&q=80'
        : garmentType === 'bottom'
          ? 'https://images.unsplash.com/photo-1473966968600-fa801b869a1a?auto=format&fit=crop&w=600&q=80'
          : 'https://images.unsplash.com/photo-1602810318383-e386cc2a3ccf?auto=format&fit=crop&w=600&q=80';

    const finalImg = imageDataUrl || fallbackThumb;

    onImportComplete({
      key: `custom-${Date.now()}`,
      shopName: parsedInfo ? parsedInfo.platform : 'Đồ Của Bạn',
      name: finalName,
      garment3dType: garmentType,
      genderTarget,
      fitStyle,
      colorHex,
      colorName: colorAdvice.colorName,
      img: finalImg,
      thumb: finalImg,
      fabric: `Form ${fitStyle === 'oversize' ? 'Oversize (Rộng)' : fitStyle === 'slim' ? 'Slim-Fit (Ôm)' : 'Regular (Vừa)'} · Màu ${colorAdvice.colorName}`,
      sourceUrl: urlInput.trim() || undefined,
    });
  };

  return (
    <div className="p-3 rounded-2xl bg-gradient-to-br from-indigo-950/90 via-slate-900/95 to-stone-950/95 border border-cyan-400/40 shadow-xl space-y-3 text-white">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <Sparkles size={14} className="text-cyan-300 shrink-0" />
          <span className="text-xs font-black tracking-tight truncate">
            Thử đồ từ Link Shopee / Ảnh bất kỳ
          </span>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg bg-white/10 hover:bg-white/20 text-stone-300 cursor-pointer"
            aria-label="Đóng"
          >
            <X size={13} />
          </button>
        )}
      </div>

      {/* Step 1: Paste URL */}
      <div className="flex items-center gap-1.5">
        <div className="relative flex-1 min-w-0">
          <Link2 size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-stone-400" />
          <input
            type="url"
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleAnalyzeUrl()}
            placeholder="Dán link Shopee, Lazada, TikTok..."
            className="w-full pl-8 pr-2.5 py-2 rounded-xl bg-white/10 border border-white/15 text-[11px] text-white placeholder:text-stone-400 focus:outline-none focus:border-cyan-400"
          />
        </div>
        <button
          type="button"
          onClick={handleAnalyzeUrl}
          className="px-3 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-black text-[11px] whitespace-nowrap cursor-pointer shrink-0"
        >
          Đọc link
        </button>
      </div>

      {/* Step 2: Upload / Paste Product Image */}
      <div className="flex items-center gap-2.5">
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => e.target.files?.[0] && void loadImageFile(e.target.files[0])}
        />
        {imageDataUrl ? (
          <div className="relative w-14 h-16 rounded-xl overflow-hidden border-2 border-cyan-400 shrink-0 bg-white">
            <img src={imageDataUrl} alt="Imported garment" className="w-full h-full object-cover" />
            <button
              type="button"
              onClick={() => setImageDataUrl('')}
              className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-rose-600 text-white flex items-center justify-center cursor-pointer"
              title="Xóa ảnh"
            >
              <X size={10} />
            </button>
          </div>
        ) : null}

        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="flex-1 py-2.5 px-3 rounded-xl border border-dashed border-cyan-400/60 bg-cyan-500/10 hover:bg-cyan-500/20 text-cyan-100 text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
        >
          <UploadCloud size={14} />
          <span>{imageDataUrl ? 'Đổi ảnh sản phẩm' : 'Chọn ảnh đồ / Dán ảnh chụp (Ctrl+V)'}</span>
        </button>
      </div>

      {statusMsg && (
        <p className="text-[10px] leading-snug text-cyan-200 bg-cyan-950/60 border border-cyan-500/30 rounded-xl px-2.5 py-1.5 flex items-start gap-1.5">
          <ClipboardPaste size={12} className="shrink-0 mt-0.5 text-cyan-300" />
          <span>{statusMsg}</span>
        </p>
      )}

      {/* Name input */}
      <input
        type="text"
        value={productName}
        onChange={(e) => setProductName(e.target.value)}
        placeholder="Tên món đồ (VD: Áo polo nam đen Shopee...)"
        className="w-full px-3 py-1.5 rounded-xl bg-white/10 border border-white/15 text-[11px] text-white placeholder:text-stone-400 focus:outline-none focus:border-cyan-400"
      />

      {/* Gender (Nam / Nữ) + Type + Fit Style */}
      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1">
          <span className="text-[10px] font-bold text-stone-300 block">Phom giới tính</span>
          <div className="grid grid-cols-2 gap-1 p-0.5 rounded-xl bg-white/10">
            <button
              type="button"
              onClick={() => setGenderTarget('male')}
              className={`py-1 rounded-lg text-[10px] font-black cursor-pointer ${
                genderTarget === 'male' ? 'bg-blue-500 text-white' : 'text-stone-300'
              }`}
            >
              Nam
            </button>
            <button
              type="button"
              onClick={() => setGenderTarget('female')}
              className={`py-1 rounded-lg text-[10px] font-black cursor-pointer ${
                genderTarget === 'female' ? 'bg-pink-500 text-white' : 'text-stone-300'
              }`}
            >
              Nữ
            </button>
          </div>
        </div>

        <div className="space-y-1">
          <span className="text-[10px] font-bold text-stone-300 block">Loại trang phục</span>
          <div className="grid grid-cols-3 gap-1 p-0.5 rounded-xl bg-white/10">
            {[
              { id: 'top' as const, label: 'Áo' },
              { id: 'bottom' as const, label: 'Quần' },
              { id: 'full' as const, label: 'Đầm/Set' },
            ].map((it) => (
              <button
                key={it.id}
                type="button"
                onClick={() => setGarmentType(it.id)}
                className={`py-1 rounded-lg text-[10px] font-black cursor-pointer ${
                  garmentType === it.id ? 'bg-white text-stone-950' : 'text-stone-300'
                }`}
              >
                {it.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Fit Style */}
      <div className="space-y-1">
        <span className="text-[10px] font-bold text-stone-300 block">Kiểu Form áo/quần</span>
        <div className="grid grid-cols-3 gap-1 p-0.5 rounded-xl bg-white/10">
          {[
            { id: 'slim' as const, label: 'Ôm (Slim)' },
            { id: 'regular' as const, label: 'Vừa (Regular)' },
            { id: 'oversize' as const, label: 'Rộng (Oversize)' },
          ].map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFitStyle(f.id)}
              className={`py-1 rounded-lg text-[10px] font-black cursor-pointer ${
                fitStyle === f.id ? 'bg-emerald-500 text-white' : 'text-stone-300'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {/* Color Picker & Harmony Hint */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-[10px]">
          <span className="font-bold text-stone-300 flex items-center gap-1">
            <Palette size={11} className="text-amber-300" />
            Màu đồ: <strong className="text-white">{colorAdvice.colorName}</strong>
          </span>
          <span className="font-mono text-stone-400">{colorHex}</span>
        </div>
        <div className="flex items-center gap-1.5 flex-wrap">
          {QUICK_GARMENT_COLORS.map((c) => (
            <button
              key={c.hex}
              type="button"
              onClick={() => setColorHex(c.hex)}
              className={`w-6 h-6 rounded-full border-2 flex items-center justify-center cursor-pointer transition-transform ${
                colorHex.toUpperCase() === c.hex.toUpperCase()
                  ? 'border-cyan-300 scale-110'
                  : 'border-white/30'
              }`}
              style={{ backgroundColor: c.hex }}
              title={c.name}
            >
              {colorHex.toUpperCase() === c.hex.toUpperCase() && (
                <Check size={11} className={c.hex === '#F8FAFC' ? 'text-slate-900' : 'text-white'} />
              )}
            </button>
          ))}
        </div>
      </div>

      <button
        type="button"
        onClick={handleSubmit}
        className="w-full py-2.5 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white font-black text-xs flex items-center justify-center gap-1.5 shadow-lg cursor-pointer"
      >
        <Shirt size={14} />
        <span>Mặc thử &amp; Gợi ý Size ngay</span>
      </button>
    </div>
  );
};
