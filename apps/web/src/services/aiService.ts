// ============================================================
// AI MEASUREMENT SERVICE BRIDGE
// Primary path: Asynchronous Task Queue & Polling via API Gateway
//   POST /api/v1/measurements/analyze -> 202 { jobId, pollUrl }
//   GET  /api/v1/measurements/jobs/:jobId -> SUCCEEDED | FAILED
// Dev fallback: Direct FastAPI AI-Worker when Node Gateway is offline.
// ============================================================

import { recommendGarmentSizes, GarmentSizeOutput } from '@/utils/garmentSizeCalculator';
import { anthropometryCalculator, computeLimbGirthsFromHeight } from '@/features/anthropometry/calculator';
import { loadPlatformConfig, syncPlatformConfigFromBackend } from './platformConfig';
import { GATEWAY_ORIGIN, getAccessToken } from './apiClient';

export type BodyRegionProfile = "vn_asia" | "international";

export interface AiMeasurementResponse {
  status: "success" | "error";
  subject_metadata: {
    gender: string;
    region?: BodyRegionProfile | string;
    input_height_cm: number;
    input_weight_kg: number;
  };
  calibration_info?: {
    region: string;
    mode?: "with_hw" | "image_only" | "raw" | string;
    applied: boolean;
    model_version: string;
    oof_mae_11_cm?: number;
    oof_mae_3main_cm?: number;
    latency_ms?: number;
    reason?: string;
  };
  iso_8559_measurements: {
    chieu_cao_cm: number;
    vong_nguc_cm: number;
    vong_eo_cm: number;
    vong_mong_cm: number;
    rong_vai_cm: number;
    dai_tay_cm: number;
    vong_bap_tay_cm?: number;
    vong_co_tay_cm?: number;
    vong_dui_cm?: number;
    vong_bap_chan_cm?: number;
    vong_co_chan_cm?: number;
    dai_chan_inseam_cm: number;
    can_nang_kg?: number;
  };
  garment_size_recommendations: {
    topwear_shirt_size: string;
    bottomwear_trouser_size: string;
    waist_inches: number;
    inseam_inches: number;
    body_shape_classification: string;
    ease_allowance_recommendation: {
      slim_fit_chest_cm: number;
      regular_fit_chest_cm: number;
      trouser_waist_ease_cm: number;
    };
    topwear?: GarmentSizeOutput["topwear"];
    bottomwear?: GarmentSizeOutput["bottomwear"];
  };
  execution_time_seconds: number;
  is_live_backend?: boolean;
  fallback_reason?: string;
}

const LOCAL_DIRECT_AI_ENDPOINTS = [
  "http://127.0.0.1:8000/api/v1/measure",
  "http://localhost:8000/api/v1/measure",
];

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function buildMeasureFormData(params: {
  frontFile: File | Blob;
  sideFile?: File | Blob;
  height_cm?: number;
  weight_kg?: number;
  gender: "male" | "female" | "neutral";
  region?: BodyRegionProfile;
}): FormData {
  const formData = new FormData();
  formData.append("file", params.frontFile);
  if (params.sideFile) {
    formData.append("side_file", params.sideFile);
  }
  if (params.height_cm !== undefined && Number.isFinite(params.height_cm) && params.height_cm > 0) {
    formData.append("height_cm", String(params.height_cm));
  }
  if (params.weight_kg !== undefined && Number.isFinite(params.weight_kg) && params.weight_kg > 0) {
    formData.append("weight_kg", String(params.weight_kg));
  }
  formData.append("gender", params.gender);
  formData.append("region", params.region || "vn_asia");
  return formData;
}

function buildGarmentRecommendationBundle(params: {
  gender: "male" | "female" | "neutral";
  height_cm: number;
  weight_kg: number;
  chest_cm: number;
  waist_cm: number;
  hips_cm: number;
  shoulder_cm: number;
  inseam_cm: number;
}): AiMeasurementResponse["garment_size_recommendations"] {
  const enriched = recommendGarmentSizes(params);
  return {
    topwear_shirt_size: enriched.topwear.recommended_label,
    bottomwear_trouser_size: enriched.bottomwear.tag,
    waist_inches: enriched.bottomwear.waist_inches,
    inseam_inches: enriched.bottomwear.inseam_inches,
    body_shape_classification: enriched.body_shape_classification,
    ease_allowance_recommendation: enriched.ease_allowance_recommendation,
    topwear: enriched.topwear,
    bottomwear: enriched.bottomwear,
  };
}

function normalizeAiWorkerPayload(
  data: any,
  input: { height_cm?: number; weight_kg?: number; gender: "male" | "female" | "neutral" }
): AiMeasurementResponse {
  const { height_cm, weight_kg, gender } = input;
  const rawMeas = data.iso_8559_measurements?.so_do_may_mac_cm || data.iso_8559_measurements || {};
  const chieu_cao = Number(rawMeas.chieu_cao || rawMeas.chieu_cao_cm || height_cm || 172.0);
  const vong_nguc = Number(rawMeas.vong_nguc || rawMeas.vong_nguc_cm || 92.0);
  const vong_eo = Number(rawMeas.vong_eo || rawMeas.vong_eo_cm || 78.0);
  const vong_mong = Number(rawMeas.vong_hong || rawMeas.vong_mong || rawMeas.vong_mong_cm || 94.0);
  const rong_vai = Number(rawMeas.rong_vai || rawMeas.rong_vai_cm || 42.0);
  const dai_tay = Number(rawMeas.dai_tay_ao || rawMeas.dai_tay || rawMeas.dai_tay_cm || 58.0);
  const dai_chan = Number(rawMeas.dai_chan_inseam || rawMeas.dai_chan_inseam_cm || 76.0);
  const can_nang = Number(rawMeas.can_nang_uoc_tinh_kg || weight_kg || 70.0);

  const limbDefaults = computeLimbGirthsFromHeight(chieu_cao, can_nang, gender);
  const vong_bap_tay = Number(rawMeas.vong_bap_tay || rawMeas.vong_bap_tay_cm || limbDefaults.bicepGirth);
  const vong_co_tay = Number(rawMeas.vong_co_tay || rawMeas.vong_co_tay_cm || limbDefaults.wristGirth);
  const vong_dui = Number(rawMeas.vong_dui || rawMeas.vong_dui_cm || limbDefaults.thighGirth);
  const vong_bap_chan = Number(rawMeas.vong_bap_chan || rawMeas.vong_bap_chan_cm || limbDefaults.calfGirth);
  const vong_co_chan = Number(rawMeas.vong_co_chan || rawMeas.vong_co_chan_cm || limbDefaults.ankleGirth);

  let garmentRecs = data.garment_size_recommendations;
  if (!garmentRecs || !garmentRecs.topwear) {
    garmentRecs = buildGarmentRecommendationBundle({
      gender,
      height_cm: chieu_cao,
      weight_kg: can_nang,
      chest_cm: vong_nguc,
      waist_cm: vong_eo,
      hips_cm: vong_mong,
      shoulder_cm: rong_vai,
      inseam_cm: dai_chan,
    });
  }

  return {
    status: "success",
    is_live_backend: true,
    subject_metadata: data.subject_metadata || {
      gender,
      input_height_cm: height_cm ?? chieu_cao,
      input_weight_kg: weight_kg ?? can_nang,
    },
    calibration_info: data.calibration_info,
    iso_8559_measurements: {
      chieu_cao_cm: chieu_cao,
      vong_nguc_cm: vong_nguc,
      vong_eo_cm: vong_eo,
      vong_mong_cm: vong_mong,
      rong_vai_cm: rong_vai,
      dai_tay_cm: dai_tay,
      vong_bap_tay_cm: vong_bap_tay,
      vong_co_tay_cm: vong_co_tay,
      vong_dui_cm: vong_dui,
      vong_bap_chan_cm: vong_bap_chan,
      vong_co_chan_cm: vong_co_chan,
      dai_chan_inseam_cm: dai_chan,
      can_nang_kg: can_nang,
    },
    garment_size_recommendations: garmentRecs,
    execution_time_seconds: data.execution_time_seconds || 2.5,
  };
}

const AI_POLL_TIMEOUT_MS = 60_000;

function buildFormulaFallbackMeasurement(
  params: { height_cm?: number; weight_kg?: number; gender: "male" | "female" | "neutral" },
  reason: string
): AiMeasurementResponse {
  const hasHeight =
    params.height_cm !== undefined && Number.isFinite(params.height_cm) && params.height_cm > 0;
  const hasWeight =
    params.weight_kg !== undefined && Number.isFinite(params.weight_kg) && params.weight_kg > 0;

  if (!hasHeight || !hasWeight) {
    throw new Error(
      `${reason} Thuật toán ISO 8559-1 cần đủ Chiều cao (cm) và Cân nặng (kg) thực tế để tính số đo — vui lòng nhập bổ sung rồi thử lại.`
    );
  }

  const resolvedHeight = Number(params.height_cm);
  const resolvedWeight = Number(params.weight_kg);
  const est = anthropometryCalculator.estimateFromBiometrics({
    height_cm: resolvedHeight,
    weight_kg: resolvedWeight,
    gender: params.gender,
  });
  const garmentRecs = buildGarmentRecommendationBundle({
    gender: params.gender,
    height_cm: est.height,
    weight_kg: resolvedWeight,
    chest_cm: est.chestGirth,
    waist_cm: est.waistGirth,
    hips_cm: est.hipGirth,
    shoulder_cm: est.shoulderBreadth,
    inseam_cm: est.insideLegLength,
  });

  return {
    status: "success",
    is_live_backend: false,
    fallback_reason: reason,
    subject_metadata: {
      gender: params.gender,
      input_height_cm: est.height,
      input_weight_kg: resolvedWeight,
    },
    iso_8559_measurements: {
      chieu_cao_cm: est.height,
      vong_nguc_cm: est.chestGirth,
      vong_eo_cm: est.waistGirth,
      vong_mong_cm: est.hipGirth,
      rong_vai_cm: est.shoulderBreadth,
      dai_tay_cm: est.armLength,
      vong_bap_tay_cm: est.bicepGirth,
      vong_co_tay_cm: est.wristGirth,
      vong_dui_cm: est.thighGirth,
      vong_bap_chan_cm: est.calfGirth,
      vong_co_chan_cm: est.ankleGirth,
      dai_chan_inseam_cm: est.insideLegLength,
      can_nang_kg: resolvedWeight,
    },
    garment_size_recommendations: garmentRecs,
    execution_time_seconds: 0.05,
  };
}

async function runViaAsyncGatewayQueue(params: {
  frontFile: File | Blob;
  sideFile?: File | Blob;
  height_cm?: number;
  weight_kg?: number;
  gender: "male" | "female" | "neutral";
  region?: BodyRegionProfile;
}): Promise<AiMeasurementResponse | null> {
  const token = getAccessToken();
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;

  const submitRes = await fetch(`${GATEWAY_ORIGIN}/api/v1/measurements/analyze`, {
    method: "POST",
    headers,
    body: buildMeasureFormData(params),
    credentials: "include",
  });

  if (submitRes.status === 404 || submitRes.status === 502 || submitRes.status === 503 || submitRes.status === 504) {
    return null; // Gateway / AI worker unreachable or overloaded -> allow fallback
  }

  const submitJson: any = await submitRes.json().catch(() => null);
  if (!submitRes.ok || !submitJson?.data?.jobId) {
    const errMsg = submitJson?.error?.message || `HTTP ${submitRes.status}`;
    if (submitRes.status === 429) {
      throw new Error(`Dữ liệu ảnh hoặc thông số chưa hợp lệ (429): ${errMsg}`);
    }
    if (submitRes.status >= 400 && submitRes.status < 500 && submitRes.status !== 408) {
      throw new Error(`Dữ liệu ảnh hoặc thông số chưa hợp lệ (${submitRes.status}): ${errMsg}`);
    }
    throw new Error(errMsg);
  }

  const pollUrl = submitJson.data.pollUrl || `/api/v1/measurements/jobs/${submitJson.data.jobId}`;
  const deadlineMs = Date.now() + AI_POLL_TIMEOUT_MS;

  while (Date.now() < deadlineMs) {
    await sleep(750);
    const pollRes = await fetch(`${GATEWAY_ORIGIN}${pollUrl}`, {
      headers,
      credentials: "include",
    });
    const pollJson: any = await pollRes.json().catch(() => null);
    const job = pollJson?.data;
    if (!pollRes.ok || !job) continue;

    if (job.status === "SUCCEEDED" && job.result) {
      return normalizeAiWorkerPayload(job.result, params);
    }
    if (job.status === "FAILED") {
      const msg = String(job.errorMessage || "AI Worker xử lý thất bại.");
      if (
        msg.includes("Không phát hiện") ||
        msg.includes("chỉ thấy khuôn mặt") ||
        msg.includes("quá nhỏ") ||
        msg.includes("toàn thân") ||
        msg.includes("Không thể giải mã") ||
        (msg.includes("ảnh") && msg.includes("400"))
      ) {
        throw new Error(`Dữ liệu ảnh hoặc thông số chưa hợp lệ (400): ${msg}`);
      }
      throw new Error(msg);
    }
  }

  throw new Error("Quá thời gian chờ AI Worker xử lý ảnh 3D (60s).");
}

function isAiInfraOverloadOrTimeout(err: unknown): boolean {
  if (!(err instanceof Error)) return true;
  const msg = err.message;
  if (msg.startsWith("Dữ liệu ảnh hoặc thông số chưa hợp lệ")) return false;
  return (
    msg.includes("Quá thời gian chờ AI Worker") ||
    msg.includes("chưa sẵn sàng") ||
    msg.includes("unavailable") ||
    msg.includes("Failed to fetch") ||
    msg.includes("timeout") ||
    msg.includes("SMPLer-X") ||
    msg.includes("AI Worker") ||
    msg.includes("HTTP 5")
  );
}

async function resolveActivePlatformConfig() {
  const synced = await Promise.race([
    syncPlatformConfigFromBackend(false).catch(() => null),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), 2000)),
  ]);
  return synced?.config ?? loadPlatformConfig();
}

async function tryDirectLocalAiEndpoints(params: {
  frontFile: File | Blob;
  sideFile?: File | Blob;
  height_cm?: number;
  weight_kg?: number;
  gender: "male" | "female" | "neutral";
  region?: BodyRegionProfile;
}): Promise<{ result: AiMeasurementResponse | null; lastError: unknown }> {
  let lastError: unknown = null;
  for (const endpoint of LOCAL_DIRECT_AI_ENDPOINTS) {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 30000);

      const res = await fetch(endpoint, {
        method: "POST",
        body: buildMeasureFormData(params),
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      if (res.ok) {
        const data = await res.json();
        return { result: normalizeAiWorkerPayload(data, params), lastError: null };
      }
      const errText = await res.text().catch(() => `HTTP ${res.status}`);
      const clientErr = new Error(`Dữ liệu ảnh hoặc thông số chưa hợp lệ (${res.status}): ${errText}`);
      if (res.status >= 400 && res.status < 500 && res.status !== 404 && res.status !== 408 && res.status !== 429) {
        throw clientErr;
      }
      lastError = clientErr;
    } catch (err) {
      if (err instanceof Error && err.message.startsWith("Dữ liệu ảnh hoặc thông số chưa hợp lệ")) {
        throw err;
      }
      lastError = err;
    }
  }
  return { result: null, lastError };
}

/**
 * Dispatches body scan to the Gateway Async Measurement Queue (SMPLer-X / ISO 8559).
 * Transparently falls back to the verified ISO 8559-1 & SMPL-X priors anthropometric regression formula
 * after 60s timeout or when the AI Worker is overloaded/unavailable (never on 400/429).
 */
export async function runAiMeasurement(params: {
  frontFile: File | Blob;
  sideFile?: File | Blob;
  height_cm?: number;
  weight_kg?: number;
  gender: "male" | "female" | "neutral";
  region?: BodyRegionProfile;
}): Promise<AiMeasurementResponse> {
  const activeConfig = await resolveActivePlatformConfig();

  if (!activeConfig.aiMeasurementEnabled) {
    return buildFormulaFallbackMeasurement(
      params,
      "Quản trị viên đã tắt Model AI 3D (SMPLer-X) — đang đo bằng Thuật toán ISO 8559-1."
    );
  }

  let lastError: unknown = null;
  const isLocalBrowser =
    typeof window !== "undefined" &&
    (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1");

  let gatewayUnreachable = false;
  try {
    const queued = await runViaAsyncGatewayQueue(params);
    if (queued) return queued;
    gatewayUnreachable = true;
    lastError = new Error("Dịch vụ AI 3D hiện đang quá tải hoặc chưa sẵn sàng qua Gateway.");
  } catch (err) {
    if (err instanceof Error && err.message.startsWith("Dữ liệu ảnh hoặc thông số chưa hợp lệ")) {
      throw err;
    }
    lastError = err;
    if (isAiInfraOverloadOrTimeout(err)) {
      return buildFormulaFallbackMeasurement(
        params,
        "Model AI 3D đang quá tải hoặc quá 60s phản hồi — đã tự động ước lượng theo công thức ISO 8559."
      );
    }
  }

  if (gatewayUnreachable && isLocalBrowser) {
    const localAttempt = await tryDirectLocalAiEndpoints(params);
    if (localAttempt.result) return localAttempt.result;
    if (localAttempt.lastError) lastError = localAttempt.lastError;
  }

  return buildFormulaFallbackMeasurement(
    params,
    lastError instanceof Error
      ? `Dịch vụ AI 3D tạm gián đoạn (${lastError.message}) — đã tự động ước lượng theo công thức ISO 8559.`
      : "Dịch vụ AI 3D tạm gián đoạn — đã tự động ước lượng theo công thức ISO 8559."
  );
}

export interface VirtualTryOn2DResponse {
  resultDataUrl: string;
  provider: string;
  clothType: string;
  executionTimeMs: number;
}

/**
 * Calls Gateway -> Measurement Service -> AI Worker (CatVTON) to dress a shop garment
 * onto the user's uploaded photo in 2D.
 */
export async function requestVirtualTryOn2D(params: {
  personDataUrl: string;
  garmentImageUrl: string;
  garmentType: "top" | "bottom" | "full";
  targetColorHex?: string;
  secondGarmentImageUrl?: string;
  secondGarmentType?: "top" | "bottom";
}): Promise<VirtualTryOn2DResponse> {
  const personBlob = await (await fetch(params.personDataUrl)).blob();
  const fd = new FormData();
  fd.append("person_image", personBlob, "person.png");

  const appendGarmentField = async (
    rawUrl: string,
    fileField: string,
    urlField: string,
    fileName: string
  ) => {
    let resolved = rawUrl;
    if (resolved.startsWith("/") && typeof window !== "undefined") {
      resolved = `${window.location.origin}${resolved}`;
    }
    if (resolved.startsWith("data:image/") || (typeof window !== "undefined" && resolved.startsWith(window.location.origin))) {
      try {
        const gRes = await fetch(resolved);
        if (gRes.ok) {
          const gBlob = await gRes.blob();
          fd.append(fileField, gBlob, fileName);
          return;
        }
      } catch {
        // fallback to URL field
      }
    }
    fd.append(urlField, resolved);
  };

  await appendGarmentField(params.garmentImageUrl, "garment_image", "garment_image_url", "garment.png");
  fd.append("garment_type", params.garmentType);

  if (params.targetColorHex) {
    fd.append("target_color_hex", params.targetColorHex);
  }
  if (params.secondGarmentImageUrl) {
    await appendGarmentField(
      params.secondGarmentImageUrl,
      "second_garment_image",
      "second_garment_image_url",
      "second_garment.png"
    );
    if (params.secondGarmentType) {
      fd.append("second_garment_type", params.secondGarmentType);
    }
  }

  const token = getAccessToken();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 180_000);

  try {
    const res = await fetch(`${GATEWAY_ORIGIN}/api/v1/measurements/try-on-2d`, {
      method: "POST",
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      body: fd,
      credentials: "include",
      signal: controller.signal,
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.success || !json?.data?.resultDataUrl) {
      throw new Error(
        json?.error?.message ||
          json?.detail ||
          `AI Try-On 2D chưa phản hồi (HTTP ${res.status}).`
      );
    }
    return json.data as VirtualTryOn2DResponse;
  } finally {
    clearTimeout(timer);
  }
}
