import http from 'node:http';
import https from 'node:https';
import type { Request, Response } from 'express';
import { ErrorCode } from '@fitvision3d/shared-contracts';

const DEFAULT_PROXY_TIMEOUT_MS = 35_000;
const AI_PROXY_TIMEOUT_MS = 180_000;

export function forwardHttpRequest(req: Request, res: Response, upstreamBaseUrl: string): void {
  const upstreamUrl = new URL(req.originalUrl, upstreamBaseUrl);
  const client = upstreamUrl.protocol === 'https:' ? https : http;
  const isHeavyAiRoute =
    req.originalUrl.includes('/try-on-2d') || req.originalUrl.includes('/measurements/analyze');
  const timeoutMs = isHeavyAiRoute ? AI_PROXY_TIMEOUT_MS : DEFAULT_PROXY_TIMEOUT_MS;

  const headers: http.OutgoingHttpHeaders = {
    ...req.headers,
    host: upstreamUrl.host,
    'x-forwarded-for': req.ip || req.socket.remoteAddress || '',
    'x-forwarded-host': req.headers.host || '',
    'x-forwarded-proto': req.protocol,
  };

  const proxyReq = client.request(
    upstreamUrl,
    {
      method: req.method,
      headers,
      timeout: timeoutMs,
    },
    (proxyRes) => {
      if (res.headersSent) return;
      res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
      proxyRes.pipe(res);
    }
  );

  proxyReq.on('timeout', () => {
    proxyReq.destroy(new Error('Upstream timeout'));
  });

  proxyReq.on('error', (err: any) => {
    if (res.headersSent) return;
    const isTimeout = err?.message === 'Upstream timeout';
    res.status(isTimeout ? 504 : 502).json({
      success: false,
      data: null,
      error: {
        code: ErrorCode.INTERNAL_SERVER_ERROR,
        message: isTimeout
          ? 'Dịch vụ upstream phản hồi quá thời gian.'
          : 'Không thể kết nối tới dịch vụ upstream.',
      },
      timestamp: new Date().toISOString(),
    });
  });

  req.pipe(proxyReq);
}

