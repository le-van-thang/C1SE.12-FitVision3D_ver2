import app from './app.js';
import { env } from './config/env.js';

const server = app.listen(env.PORT, '0.0.0.0', () => {
  console.log(`🚪 [api-gateway] Unified entrypoint running at http://0.0.0.0:${env.PORT}`);
  console.log(`   -> auth:        ${env.AUTH_SERVICE_URL}`);
  console.log(`   -> commerce:    ${env.COMMERCE_SERVICE_URL}`);
  console.log(`   -> measurement: ${env.MEASUREMENT_SERVICE_URL}`);
  console.log(`   -> ai-worker:   ${env.AI_WORKER_URL}`);
});

const gracefulShutdown = (signal: string) => {
  console.log(`[api-gateway] ${signal} received. Shutting down...`);
  server.close(() => process.exit(0));
};

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

