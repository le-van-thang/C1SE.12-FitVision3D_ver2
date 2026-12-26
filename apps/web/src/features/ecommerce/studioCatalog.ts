// ==============================================================================
// studioCatalog.ts — Kho đồ mẫu thật (phân tách Nam / Nữ rõ ràng),
// bảng thông số may mặc riêng biệt Nam/Nữ chuẩn TCVN 5782:2009 + ISO 8559-2,
// bộ trích xuất màu chủ đạo & tư vấn phối màu + phân tích link sàn TMĐT.
// ==============================================================================

export type GarmentSizeKey = 'XS' | 'S' | 'M' | 'L' | 'XL' | 'XXL';
export type GarmentFitStyle = 'slim' | 'regular' | 'oversize';

export interface GarmentDimensionSpec {
  chest: number;
  waist: number;
  hip: number;
  shoulder: number;
}

export const SIZE_LIST: GarmentSizeKey[] = ['XS', 'S', 'M', 'L', 'XL', 'XXL'];

/**
 * Bảng thông số thành phẩm chuẩn NAM (đã bao gồm độ cử động cơ bản Regular Fit)
 * Căn chỉnh theo TCVN 5782:2009 & ISO 8559-2 (thể trạng Nam Việt Nam / Châu Á).
 */
export const MALE_GARMENT_SPECS: Record<GarmentSizeKey, GarmentDimensionSpec> = {
  XS: { chest: 90, waist: 75, hip: 90, shoulder: 41.5 },
  S: { chest: 95, waist: 80, hip: 94, shoulder: 43.0 },
  M: { chest: 100, waist: 85, hip: 98, shoulder: 44.5 },
  L: { chest: 106, waist: 91, hip: 103, shoulder: 46.0 },
  XL: { chest: 112, waist: 97, hip: 108, shoulder: 47.5 },
  XXL: { chest: 118, waist: 103, hip: 114, shoulder: 49.0 },
};

/**
 * Bảng thông số thành phẩm chuẩn NỮ (phân tách riêng giải phẫu Nữ: vai thon, eo nhỏ, hông nở)
 * Căn chỉnh theo TCVN 5782:2009 & ISO 8559-2 (thể trạng Nữ Việt Nam / Châu Á).
 */
export const FEMALE_GARMENT_SPECS: Record<GarmentSizeKey, GarmentDimensionSpec> = {
  XS: { chest: 82, waist: 66, hip: 88, shoulder: 36.0 },
  S: { chest: 86, waist: 70, hip: 92, shoulder: 37.5 },
  M: { chest: 90, waist: 74, hip: 96, shoulder: 39.0 },
  L: { chest: 95, waist: 79, hip: 101, shoulder: 40.5 },
  XL: { chest: 100, waist: 84, hip: 106, shoulder: 42.0 },
  XXL: { chest: 106, waist: 90, hip: 112, shoulder: 43.5 },
};

export function getGenderGarmentSpecs(gender: 'male' | 'female'): Record<GarmentSizeKey, GarmentDimensionSpec> {
  return gender === 'female' ? FEMALE_GARMENT_SPECS : MALE_GARMENT_SPECS;
}

export function getFitStyleEaseOffset(fitStyle?: GarmentFitStyle): number {
  if (fitStyle === 'slim') return -2.5;
  if (fitStyle === 'oversize') return 6.0;
  return 0;
}

export interface RealCatalogSeed {
  key: string;
  shopName: string;
  name: string;
  category: 'everyday' | 'formal' | 'athletic' | 'party' | 'street';
  garment3dType: 'top' | 'bottom' | 'full';
  genderTarget: 'male' | 'female';
  fitStyle: GarmentFitStyle;
  tag: string;
  price: number;
  chest_ease: number;
  waist_ease: number;
  colorHex: string;
  colorName: string;
  img: string;
  thumb: string;
  fabric: string;
  sourceUrl?: string;
}

/**
 * 12 mẫu trang phục thật (6 Nam + 6 Nữ) — ảnh thật độ phân giải cao,
 * phân tách rõ ràng phom dáng Nam và Nữ.
 */
export const REAL_STUDIO_CATALOG: RealCatalogSeed[] = [
  // ==================== 6 MẪU NAM ====================
  {
    key: 'real-m-oxford',
    shopName: 'FitVision Men',
    name: 'Áo Sơ Mi Oxford Trắng Classic',
    category: 'formal',
    garment3dType: 'top',
    genderTarget: 'male',
    fitStyle: 'regular',
    tag: 'Sơ Mi Nam',
    price: 490000,
    chest_ease: 5.5,
    waist_ease: 5.0,
    colorHex: '#F8FAFC',
    colorName: 'Trắng Sữa',
    img: 'https://images.unsplash.com/photo-1602810318383-e386cc2a3ccf?auto=format&fit=crop&w=800&q=80',
    thumb: 'https://images.unsplash.com/photo-1602810318383-e386cc2a3ccf?auto=format&fit=crop&w=360&q=80',
    fabric: '100% Cotton Oxford Dệt Nổi Thoáng Khí',
  },
  {
    key: 'real-m-polo-navy',
    shopName: 'FitVision Men',
    name: 'Áo Polo Piqué Xanh Navy Công Sở',
    category: 'everyday',
    garment3dType: 'top',
    genderTarget: 'male',
    fitStyle: 'slim',
    tag: 'Polo Nam',
    price: 380000,
    chest_ease: 4.0,
    waist_ease: 4.0,
    colorHex: '#1E3A5F',
    colorName: 'Xanh Navy',
    img: 'https://images.unsplash.com/photo-1626497764746-6dc36546b388?auto=format&fit=crop&w=800&q=80',
    thumb: 'https://images.unsplash.com/photo-1626497764746-6dc36546b388?auto=format&fit=crop&w=360&q=80',
    fabric: 'Cotton Piqué Mắt Chim Co Giãn 2 Chiều',
  },
  {
    key: 'real-m-tee-black',
    shopName: 'Local Street VN',
    name: 'Áo Thun Heavyweight Đen Form Rộng',
    category: 'street',
    garment3dType: 'top',
    genderTarget: 'male',
    fitStyle: 'oversize',
    tag: 'Oversize Nam',
    price: 290000,
    chest_ease: 8.5,
    waist_ease: 8.0,
    colorHex: '#18181B',
    colorName: 'Đen Tuyền',
    img: 'https://images.unsplash.com/photo-1521572163474-6864f9cf17ab?auto=format&fit=crop&w=800&q=80',
    thumb: 'https://images.unsplash.com/photo-1521572163474-6864f9cf17ab?auto=format&fit=crop&w=360&q=80',
    fabric: '100% Cotton 260gsm Đứng Phom Không Xù',
  },
  {
    key: 'real-m-hoodie-grey',
    shopName: 'Local Street VN',
    name: 'Áo Hoodie Nỉ Bông Xám Tiêu Unisex',
    category: 'street',
    garment3dType: 'top',
    genderTarget: 'male',
    fitStyle: 'oversize',
    tag: 'Hoodie Nam',
    price: 550000,
    chest_ease: 9.0,
    waist_ease: 8.5,
    colorHex: '#64748B',
    colorName: 'Xám Tiêu',
    img: 'https://images.unsplash.com/photo-1556821840-3a63f95609a7?auto=format&fit=crop&w=800&q=80',
    thumb: 'https://images.unsplash.com/photo-1556821840-3a63f95609a7?auto=format&fit=crop&w=360&q=80',
    fabric: 'Nỉ Cotton 380gsm Lót Bông Mịn Giữ Ấm',
  },
  {
    key: 'real-m-blazer-beige',
    shopName: 'Sartoria Atelier',
    name: 'Áo Blazer Linen Be Nâu Thanh Lịch',
    category: 'formal',
    garment3dType: 'top',
    genderTarget: 'male',
    fitStyle: 'regular',
    tag: 'Blazer Nam',
    price: 1290000,
    chest_ease: 6.0,
    waist_ease: 5.5,
    colorHex: '#C2A886',
    colorName: 'Be Cát',
    img: 'https://images.unsplash.com/photo-1507679799987-c73779587ccf?auto=format&fit=crop&w=800&q=80',
    thumb: 'https://images.unsplash.com/photo-1507679799987-c73779587ccf?auto=format&fit=crop&w=360&q=80',
    fabric: 'Linen Cotton Pha Lót Lụa Thoáng Mát',
  },
  {
    key: 'real-m-chino-charcoal',
    shopName: 'FitVision Men',
    name: 'Quần Tây Chino Xám Than Ống Đứng',
    category: 'everyday',
    garment3dType: 'bottom',
    genderTarget: 'male',
    fitStyle: 'regular',
    tag: 'Quần Nam',
    price: 520000,
    chest_ease: 4.5,
    waist_ease: 3.5,
    colorHex: '#334155',
    colorName: 'Xám Than',
    img: 'https://images.unsplash.com/photo-1473966968600-fa801b869a1a?auto=format&fit=crop&w=800&q=80',
    thumb: 'https://images.unsplash.com/photo-1473966968600-fa801b869a1a?auto=format&fit=crop&w=360&q=80',
    fabric: 'Kaki Cotton 98% + 2% Elastane Co Giãn',
  },

  // ==================== 6 MẪU NỮ ====================
  {
    key: 'real-f-silk-blouse',
    shopName: 'Atelier Nữ',
    name: 'Áo Sơ Mi Lụa Trắng Kem Công Sở',
    category: 'formal',
    garment3dType: 'top',
    genderTarget: 'female',
    fitStyle: 'regular',
    tag: 'Sơ Mi Nữ',
    price: 450000,
    chest_ease: 4.5,
    waist_ease: 4.5,
    colorHex: '#FAF5EE',
    colorName: 'Trắng Kem',
    img: 'https://images.unsplash.com/photo-1564257631407-4deb1f99d992?auto=format&fit=crop&w=800&q=80',
    thumb: 'https://images.unsplash.com/photo-1564257631407-4deb1f99d992?auto=format&fit=crop&w=360&q=80',
    fabric: 'Lụa Satin Mềm Mịn Chống Nhăn Nhẹ',
  },
  {
    key: 'real-f-babytee-pink',
    shopName: 'Local Chic VN',
    name: 'Áo Thun Baby Tee Cotton Hồng Phấn',
    category: 'everyday',
    garment3dType: 'top',
    genderTarget: 'female',
    fitStyle: 'slim',
    tag: 'Áo Thun Nữ',
    price: 240000,
    chest_ease: 2.5,
    waist_ease: 2.5,
    colorHex: '#F4A6B8',
    colorName: 'Hồng Phấn',
    img: 'https://images.unsplash.com/photo-1503342217505-b0a15ec3261c?auto=format&fit=crop&w=800&q=80',
    thumb: 'https://images.unsplash.com/photo-1503342217505-b0a15ec3261c?auto=format&fit=crop&w=360&q=80',
    fabric: 'Cotton Bo Gân Co Giãn 4 Chiều Tôn Eo',
  },
  {
    key: 'real-f-satin-dress',
    shopName: 'Atelier Nữ',
    name: 'Đầm Lụa Satin Cổ Đổ Vàng Champagne',
    category: 'party',
    garment3dType: 'full',
    genderTarget: 'female',
    fitStyle: 'slim',
    tag: 'Đầm Dự Tiệc',
    price: 980000,
    chest_ease: 3.5,
    waist_ease: 3.5,
    colorHex: '#E6CFA8',
    colorName: 'Vàng Champagne',
    img: 'https://images.unsplash.com/photo-1595777457583-95e059d581b8?auto=format&fit=crop&w=800&q=80',
    thumb: 'https://images.unsplash.com/photo-1595777457583-95e059d581b8?auto=format&fit=crop&w=360&q=80',
    fabric: 'Lụa Satin Cao Cấp Cắt Xéo Ôm Dáng',
  },
  {
    key: 'real-f-midi-sage',
    shopName: 'Local Chic VN',
    name: 'Váy Midi Linen Xanh Bơ Dạo Phố',
    category: 'everyday',
    garment3dType: 'full',
    genderTarget: 'female',
    fitStyle: 'regular',
    tag: 'Váy Midi Nữ',
    price: 620000,
    chest_ease: 4.5,
    waist_ease: 4.0,
    colorHex: '#84A98C',
    colorName: 'Xanh Bơ',
    img: 'https://images.unsplash.com/photo-1572804013309-59a88b7e92f1?auto=format&fit=crop&w=800&q=80',
    thumb: 'https://images.unsplash.com/photo-1572804013309-59a88b7e92f1?auto=format&fit=crop&w=360&q=80',
    fabric: 'Linen Tự Nhiên Thoáng Mát Chiết Eo Nhẹ',
  },
  {
    key: 'real-f-blazer-black',
    shopName: 'Atelier Nữ',
    name: 'Áo Blazer Nữ Cropped Đen Thanh Lịch',
    category: 'formal',
    garment3dType: 'top',
    genderTarget: 'female',
    fitStyle: 'regular',
    tag: 'Blazer Nữ',
    price: 890000,
    chest_ease: 5.0,
    waist_ease: 4.5,
    colorHex: '#1E293B',
    colorName: 'Đen Than',
    img: 'https://images.unsplash.com/photo-1591047139829-d91aecb6caea?auto=format&fit=crop&w=800&q=80',
    thumb: 'https://images.unsplash.com/photo-1591047139829-d91aecb6caea?auto=format&fit=crop&w=360&q=80',
    fabric: 'Tuytsi Hàn Quốc Đứng Vai Tôn Eo',
  },
  {
    key: 'real-f-jeans-wide',
    shopName: 'Local Chic VN',
    name: 'Quần Jeans Ống Suông Cạp Cao Xanh Classic',
    category: 'everyday',
    garment3dType: 'bottom',
    genderTarget: 'female',
    fitStyle: 'regular',
    tag: 'Quần Nữ',
    price: 490000,
    chest_ease: 4.0,
    waist_ease: 3.0,
    colorHex: '#3B6EA5',
    colorName: 'Xanh Denim',
    img: 'https://images.unsplash.com/photo-1541099649105-f69ad21f3246?auto=format&fit=crop&w=800&q=80',
    thumb: 'https://images.unsplash.com/photo-1541099649105-f69ad21f3246?auto=format&fit=crop&w=360&q=80',
    fabric: 'Denim Cotton 12oz Cạp Cao Hack Dáng',
  },
];

// ==============================================================================
// PHÂN TÍCH LINK SẢN PHẨM TỪ SÀN TMĐT (Shopee / Lazada / TikTok Shop / Web)
// ==============================================================================
export interface ParsedProductUrlInfo {
  platform: 'Shopee' | 'Lazada' | 'TikTok Shop' | 'Uniqlo / Zara' | 'Web Shop';
  inferredName: string;
  inferredType: 'top' | 'bottom' | 'full';
  inferredGender: 'male' | 'female' | null;
  inferredFitStyle: GarmentFitStyle;
  isDirectImageUrl: boolean;
  needsScreenshotHint: boolean;
}

export function parseExternalProductUrl(rawUrl: string): ParsedProductUrlInfo {
  const trimmed = rawUrl.trim();
  const lower = trimmed.toLowerCase();

  let platform: ParsedProductUrlInfo['platform'] = 'Web Shop';
  let needsScreenshotHint = false;

  if (lower.includes('shopee.vn') || lower.includes('shp.ee') || lower.includes('s.shopee.vn')) {
    platform = 'Shopee';
    needsScreenshotHint = true;
  } else if (lower.includes('lazada.vn') || lower.includes('lzd.co')) {
    platform = 'Lazada';
    needsScreenshotHint = true;
  } else if (lower.includes('tiktok.com') || lower.includes('vt.tiktok')) {
    platform = 'TikTok Shop';
    needsScreenshotHint = true;
  } else if (lower.includes('uniqlo.com') || lower.includes('zara.com') || lower.includes('hm.com')) {
    platform = 'Uniqlo / Zara';
    needsScreenshotHint = true;
  }

  const isDirectImageUrl = /\.(jpg|jpeg|png|webp|avif)(\?.*)?$/i.test(trimmed);

  // Extract readable slug from URL path
  let inferredName = `Sản phẩm từ ${platform}`;
  try {
    const u = new URL(trimmed.startsWith('http') ? trimmed : `https://${trimmed}`);
    const segments = u.pathname
      .split('/')
      .map((s) => decodeURIComponent(s))
      .filter((s) => s.length > 3 && !/^i\.\d+\.\d+$/.test(s) && !/^products?$/i.test(s) && !/^item$/i.test(s));

    // Pick longest descriptive segment
    const bestSeg = segments.sort((a, b) => b.length - a.length)[0];
    if (bestSeg) {
      const cleaned = bestSeg
        .replace(/-i\.\d+\.\d+.*$/i, '')
        .replace(/\.html?$/i, '')
        .replace(/[-_]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (cleaned.length >= 4 && !/^\d+$/.test(cleaned)) {
        inferredName = cleaned.charAt(0).toUpperCase() + cleaned.slice(1, 72);
      }
    }
  } catch {
    // fallback name
  }

  const textForDetect = `${lower} ${inferredName.toLowerCase()}`;

  // Detect garment type
  let inferredType: 'top' | 'bottom' | 'full' = 'top';
  if (/(dam|đầm|vay|váy|dress|jumpsuit|bo-do|bộ đồ|set-do|set đồ|suit|ao-dai|áo dài)/i.test(textForDetect)) {
    inferredType = 'full';
  } else if (/(quan|quần|jeans|jean|chino|short|pants|trouser|jogger|kaki|chan-vay|chân váy)/i.test(textForDetect)) {
    inferredType = 'bottom';
  }

  // Detect gender
  let inferredGender: 'male' | 'female' | null = null;
  if (/(nu\b|nữ|women|woman|female|dam|đầm|vay|váy|crop|babydoll|baby-tee|bra)/i.test(textForDetect)) {
    inferredGender = 'female';
  } else if (/(nam\b|men\b|man\b|male|so-mi-nam|polo-nam|quan-tay-nam)/i.test(textForDetect)) {
    inferredGender = 'male';
  }

  // Detect fit style
  let inferredFitStyle: GarmentFitStyle = 'regular';
  if (/(oversize|over-size|form-rong|form rộng|boxy|relaxed|baggy|rong\b|rộng)/i.test(textForDetect)) {
    inferredFitStyle = 'oversize';
  } else if (/(slim|body|om-body|ôm dáng|ôm body|fitted|skinny|baby-tee)/i.test(textForDetect)) {
    inferredFitStyle = 'slim';
  }

  return {
    platform,
    inferredName,
    inferredType,
    inferredGender,
    inferredFitStyle,
    isDirectImageUrl,
    needsScreenshotHint: needsScreenshotHint && !isDirectImageUrl,
  };
}

// ==============================================================================
// TRÍCH XUẤT MÀU CHỦ ĐẠO TỪ ẢNH SẢN PHẨM + TƯ VẤN PHỐI MÀU (0đ trên trình duyệt)
// ==============================================================================
export interface ColorHarmonyAdvice {
  hex: string;
  colorName: string;
  recommendedMatches: Array<{ name: string; hex: string }>;
  note: string;
}

function rgbToHex(r: number, g: number, b: number): string {
  return (
    '#' +
    [r, g, b]
      .map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}

export function classifyHexColor(hex: string): ColorHarmonyAdvice {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16) || 100;
  const g = parseInt(clean.slice(2, 4), 16) || 100;
  const b = parseInt(clean.slice(4, 6), 16) || 100;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2 / 255;
  const d = max - min;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1)) / 255;

  if (l < 0.18) {
    return {
      hex,
      colorName: 'Đen / Than Đậm',
      recommendedMatches: [
        { name: 'Trắng Kem', hex: '#FAF5EE' },
        { name: 'Xám Ghi', hex: '#94A3B8' },
        { name: 'Be Cát', hex: '#D6C4A8' },
      ],
      note: 'Tông đen giúp thon gọn vóc dáng tối đa, hợp mọi tông da Châu Á.',
    };
  }
  if (l > 0.85 && s < 0.2) {
    return {
      hex,
      colorName: 'Trắng / Kem Sáng',
      recommendedMatches: [
        { name: 'Xanh Navy', hex: '#1E3A5F' },
        { name: 'Xám Than', hex: '#334155' },
        { name: 'Nâu Bò', hex: '#9A6B4C' },
      ],
      note: 'Tông sáng trẻ trung, tôn da sáng; phối cùng quần tối màu sẽ rất tôn chiều cao.',
    };
  }
  if (s < 0.16) {
    return {
      hex,
      colorName: 'Xám Trung Tính',
      recommendedMatches: [
        { name: 'Đen Tuyền', hex: '#18181B' },
        { name: 'Trắng Sữa', hex: '#F8FAFC' },
        { name: 'Xanh Denim', hex: '#3B6EA5' },
      ],
      note: 'Gam trung tính dễ mặc hàng ngày, cực kỳ an toàn với mọi tông da.',
    };
  }

  // Hue-based classification
  let h = 0;
  if (d !== 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h = Math.round(h * 60);
    if (h < 0) h += 360;
  }

  if (h >= 195 && h <= 255) {
    return {
      hex,
      colorName: l < 0.35 ? 'Xanh Navy' : 'Xanh Dương / Denim',
      recommendedMatches: [
        { name: 'Trắng Kem', hex: '#FAF5EE' },
        { name: 'Be Sáng', hex: '#E6D7C3' },
        { name: 'Xám Nhạt', hex: '#CBD5E1' },
      ],
      note: 'Xanh dương/Navy cực kỳ nịnh tông da người Việt, tạo cảm giác gọn gàng & lịch sự.',
    };
  }
  if (h >= 75 && h < 195) {
    return {
      hex,
      colorName: l < 0.38 ? 'Xanh Rêu' : 'Xanh Bơ / Pastel',
      recommendedMatches: [
        { name: 'Trắng Sữa', hex: '#F8FAFC' },
        { name: 'Be Kem', hex: '#E8DEC8' },
        { name: 'Đen Than', hex: '#1E293B' },
      ],
      note: 'Tông xanh lá/rêu rất hợp da tông ấm Châu Á, nhìn tươi và hiện đại.',
    };
  }
  if (h >= 25 && h < 75) {
    return {
      hex,
      colorName: l > 0.65 ? 'Be / Vàng Kem' : 'Nâu Đất / Vàng Bò',
      recommendedMatches: [
        { name: 'Trắng Tinh', hex: '#FFFFFF' },
        { name: 'Xanh Navy', hex: '#1E3A5F' },
        { name: 'Đen Tuyền', hex: '#18181B' },
      ],
      note: 'Tông Be/Nâu chuẩn phong cách tối giản, rất dễ phối đồ công sở & dạo phố.',
    };
  }
  if (h >= 300 || h < 25) {
    return {
      hex,
      colorName: l > 0.65 ? 'Hồng Phấn' : 'Đỏ Đô / Rượu Vang',
      recommendedMatches: [
        { name: 'Trắng Kem', hex: '#FAF5EE' },
        { name: 'Đen Tuyền', hex: '#18181B' },
        { name: 'Xanh Denim', hex: '#3B6EA5' },
      ],
      note: 'Tông nổi bật tạo điểm nhấn tươi tắn; nên đi cùng phụ kiện/quần màu trung tính.',
    };
  }

  return {
    hex,
    colorName: 'Tím Pastel / Violet',
    recommendedMatches: [
      { name: 'Trắng Sữa', hex: '#F8FAFC' },
      { name: 'Xám Nhạt', hex: '#CBD5E1' },
      { name: 'Đen Than', hex: '#1E293B' },
    ],
    note: 'Tông cá tính, hợp phong cách trẻ trung & streetwear.',
  };
}

/**
 * Lấy mẫu màu trung tâm (vùng vải áo, bỏ viền nền trắng) từ ảnh File/DataURL bằng Canvas.
 */
export function extractDominantColorFromDataUrl(dataUrl: string): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const size = 48;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) return resolve('#3B82F6');
        ctx.drawImage(img, 0, 0, size, size);
        // Sample center 50% box (where the garment fabric usually sits)
        const start = Math.floor(size * 0.25);
        const span = Math.floor(size * 0.5);
        const data = ctx.getImageData(start, start, span, span).data;

        let rSum = 0;
        let gSum = 0;
        let bSum = 0;
        let count = 0;

        for (let i = 0; i < data.length; i += 4) {
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const a = data[i + 3];
          if (a < 180) continue;
          // Skip pure white background pixels
          if (r > 246 && g > 246 && b > 246) continue;
          rSum += r;
          gSum += g;
          bSum += b;
          count++;
        }

        if (count === 0) return resolve('#F8FAFC');
        resolve(rgbToHex(rSum / count, gSum / count, bSum / count));
      } catch {
        resolve('#3B82F6');
      }
    };
    img.onerror = () => resolve('#3B82F6');
    img.src = dataUrl;
  });
}

export const QUICK_GARMENT_COLORS: Array<{ name: string; hex: string }> = [
  { name: 'Trắng', hex: '#F8FAFC' },
  { name: 'Đen', hex: '#18181B' },
  { name: 'Navy', hex: '#1E3A5F' },
  { name: 'Xám', hex: '#64748B' },
  { name: 'Be', hex: '#C2A886' },
  { name: 'Rêu', hex: '#4D7C5D' },
  { name: 'Hồng', hex: '#F4A6B8' },
  { name: 'Đỏ Đô', hex: '#991B1B' },
];
