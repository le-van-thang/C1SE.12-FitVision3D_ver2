import app from './app.js';
import { env } from './config/env.js';
import { testConnection, closePool } from './config/database.js';
import { ensureMeasurementsSchema } from './modules/measurements/measurements.bootstrap.js';

async function bootstrap() {
  const isDbConnected = await testConnection();
  if (isDbConnected) {
    await ensureMeasurementsSchema();
  }

  const bindHost = process.env.BIND_HOST || '0.0.0.0';
  const server = app.listen(env.PORT, bindHost, () => {
    console.log(`📏 [measurement-assistant-service] Running at http://${bindHost}:${env.PORT} (schema=measurement, db=${isDbConnected ? 'connected' : 'fallback'})`);
  });

  const gracefulShutdown = async (signal: string) => {
    console.log(`[measurement-assistant-service] ${signal} received. Shutting down...`);
    server.close(async () => {
      await closePool();
      process.exit(0);
    });
  };

  process.on('SIGTERM', () => void gracefulShutdown('SIGTERM'));
  process.on('SIGINT', () => void gracefulShutdown('SIGINT'));
}

bootstrap().catch((err) => {
  console.error('❌ [measurement-assistant-service] Failed to start:', err);
  process.exit(1);
});

