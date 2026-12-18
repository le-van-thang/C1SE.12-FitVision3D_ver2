import express from 'express';
import cors from 'cors';
import { ErrorCode } from '@fitvision3d/shared-contracts';
import { createRateLimiter } from '@fitvision3d/service-kit';
import { env } from './config/env.js';
import { forwardHttpRequest } from './proxy/httpProxy.js';
import { getGatewayRouteTable } from './routes/gatewayRoutes.js';

const app = express();
app.set('trust proxy', true);

const allowedOrigins = env.CLIENT_ORIGIN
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

async function probeUpstream(name: string, baseUrl: string, healthPath = '/health') {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1500);
  try {
    const res = await fetch(`${baseUrl}${healthPath}`, { signal: controller.signal });
    return { service: name, url: baseUrl, ok: res.ok, status: res.status };
  } catch (err: any) {
    return { service: name, url: baseUrl, ok: false, error: err?.message || 'unreachable' };
  } finally {
    clearTimeout(timer);
  }
}

app.get('/health', async (_req, res) => {
  const checks = await Promise.all([
    probeUpstream('auth-service', env.AUTH_SERVICE_URL),
    probeUpstream('commerce-service', env.COMMERCE_SERVICE_URL),
    probeUpstream('measurement-assistant-service', env.MEASUREMENT_SERVICE_URL),
    probeUpstream('ai-worker', env.AI_WORKER_URL, '/api/v1/info'),
  ]);
  const allOk = checks.every((c) => c.ok);
  res.status(allOk ? 200 : 207).json({
    success: true,
    data: {
      service: 'api-gateway',
      status: allOk ? 'OK' : 'DEGRADED',
      uptimeSeconds: Math.floor(process.uptime()),
      upstreams: checks,
    },
    error: null,
    timestamp: new Date().toISOString(),
  });
});

const globalGatewayRateLimiter = createRateLimiter({
  bucket: 'gateway-global',
  windowMs: 60_000,
  maxAttempts: 180,
  keyBy: 'ip',
  directJsonResponse: true,
  skip: (req) =>
    req.path === '/health' ||
    req.path === '/api/v1/commerce/paypal/webhook' ||
    (req.method === 'GET' && req.path.startsWith('/api/v1/measurements/jobs/')),
});

// Mount reverse proxy routes BEFORE any body parser so JSON, PayPal webhooks, & multipart streams stay raw
app.use(globalGatewayRateLimiter);
for (const route of getGatewayRouteTable(env)) {
  app.use(route.prefix, (req, res) => {
    forwardHttpRequest(req, res, route.targetUrl);
  });
}

app.use((req, res) => {
  res.status(404).json({
    success: false,
    data: null,
    error: {
      code: ErrorCode.RESOURCE_NOT_FOUND,
      message: `Không tìm thấy gateway endpoint: ${req.method} ${req.originalUrl}`,
    },
    timestamp: new Date().toISOString(),
  });
});

export default app;

