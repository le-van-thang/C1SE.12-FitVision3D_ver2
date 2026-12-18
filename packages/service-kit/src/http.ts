import type { Request, Response, NextFunction, Express } from 'express';
import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { getSharedEnv } from './env.js';
import { AppError, ErrorCode, errorHandler, sendSuccess } from './response.js';

export function requireInternalServiceKey(req: Request, _res: Response, next: NextFunction): void {
  const expected = getSharedEnv().INTERNAL_SERVICE_API_KEY;
  const provided = String(req.headers['x-internal-service-key'] || '');
  if (!provided || provided !== expected) {
    return next(
      new AppError(403, ErrorCode.FORBIDDEN_INSUFFICIENT_PERMISSIONS, 'Invalid internal service credential.')
    );
  }
  next();
}

export function unwrapInternalEnvelope<T = any>(json: any): T {
  if (json && typeof json === 'object' && 'data' in json) {
    return json.data as T;
  }
  return json as T;
}

export async function callInternalService<T = any>(
  baseUrl: string,
  routePath: string,
  options: {
    method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
    body?: unknown;
    timeoutMs?: number;
  } = {}
): Promise<T> {
  const shared = getSharedEnv();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 6000);
  try {
    const res = await fetch(`${baseUrl.replace(/\/$/, '')}${routePath}`, {
      method: options.method || 'GET',
      headers: {
        'Content-Type': 'application/json',
        'x-internal-service-key': shared.INTERNAL_SERVICE_API_KEY,
      },
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });

    const json: any = await res.json().catch(() => null);
    if (!res.ok) {
      const code = (json?.error?.code as any) || ErrorCode.INTERNAL_SERVER_ERROR;
      const msg = json?.error?.message || `Internal service error (${res.status})`;
      throw new AppError(res.status, code, msg, json?.error?.details);
    }
    return unwrapInternalEnvelope<T>(json);
  } finally {
    clearTimeout(timer);
  }
}

export function createBaseExpressApp(options: {
  serviceName: string;
  captureRawBody?: boolean;
  onHealthCheck?: () => Promise<Record<string, unknown>> | Record<string, unknown>;
}): { app: Express; mountFinalHandlers: () => void } {
  const app = express();
  const shared = getSharedEnv();

  app.set('trust proxy', true);

  const allowedOrigins = shared.CLIENT_ORIGIN
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin) return callback(null, true);
        if (
          allowedOrigins.includes(origin) ||
          /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin) ||
          /^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/.test(origin) ||
          /^https:\/\/[a-z0-9-]+\.vercel\.app$/.test(origin)
        ) {
          return callback(null, true);
        }
        return callback(new Error(`CORS policy blocked origin: ${origin}`), false);
      },
      credentials: true,
    })
  );

  app.use(
    express.json({
      limit: '10mb',
      ...(options.captureRawBody
        ? {
            verify: (req: any, _res, buf) => {
              req.rawBody = buf;
            },
          }
        : {}),
    })
  );
  app.use(express.urlencoded({ extended: true }));
  app.use(cookieParser());

  app.get('/health', async (_req, res) => {
    const extra = options.onHealthCheck ? await options.onHealthCheck() : {};
    sendSuccess(res, {
      service: options.serviceName,
      status: 'OK',
      uptimeSeconds: Math.floor(process.uptime()),
      ...extra,
    });
  });

  const mountFinalHandlers = () => {
    app.use((req, _res, next) => {
      next(new AppError(404, ErrorCode.RESOURCE_NOT_FOUND, `Không tìm thấy endpoint: ${req.method} ${req.originalUrl}`));
    });
    app.use(errorHandler);
  };

  return { app, mountFinalHandlers };
}

