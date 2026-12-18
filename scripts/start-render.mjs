import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const gatewayPort = process.env.PORT || '10000';

const baseEnv = {
  ...process.env,
  NODE_OPTIONS: process.env.NODE_OPTIONS || '--max-old-space-size=128',
};

const internalServices = [
  {
    name: 'AUTH',
    cwd: path.join(rootDir, 'services', 'auth-service'),
    entry: 'src/server.ts',
    env: {
      ...baseEnv,
      PORT: '5001',
      AUTH_PORT: '5001',
      BIND_HOST: '127.0.0.1',
      COMMERCE_SERVICE_URL: 'http://127.0.0.1:5002',
      MEASUREMENT_SERVICE_URL: 'http://127.0.0.1:5003',
    },
  },
  {
    name: 'COMMERCE',
    cwd: path.join(rootDir, 'services', 'commerce-service'),
    entry: 'src/server.ts',
    env: {
      ...baseEnv,
      PORT: '5002',
      COMMERCE_PORT: '5002',
      BIND_HOST: '127.0.0.1',
      AUTH_SERVICE_URL: 'http://127.0.0.1:5001',
      MEASUREMENT_SERVICE_URL: 'http://127.0.0.1:5003',
    },
  },
  {
    name: 'MEASUREMENT',
    cwd: path.join(rootDir, 'services', 'measurement-assistant-service'),
    entry: 'src/server.ts',
    env: {
      ...baseEnv,
      PORT: '5003',
      MEASUREMENT_PORT: '5003',
      BIND_HOST: '127.0.0.1',
      AUTH_SERVICE_URL: 'http://127.0.0.1:5001',
      COMMERCE_SERVICE_URL: 'http://127.0.0.1:5002',
    },
  },
];

const gatewayService = {
  name: 'GATEWAY',
  cwd: path.join(rootDir, 'services', 'api-gateway'),
  entry: 'src/server.ts',
  env: {
    ...baseEnv,
    PORT: gatewayPort,
    GATEWAY_PORT: gatewayPort,
    AUTH_SERVICE_URL: 'http://127.0.0.1:5001',
    COMMERCE_SERVICE_URL: 'http://127.0.0.1:5002',
    MEASUREMENT_SERVICE_URL: 'http://127.0.0.1:5003',
  },
};

const tsxBin = path.join(rootDir, 'node_modules', '.bin', process.platform === 'win32' ? 'tsx.cmd' : 'tsx');
const children = [];

function startService(svc) {
  console.log(`[RENDER-START] Launching ${svc.name} (${svc.entry})...`);
  const child = spawn(tsxBin, [svc.entry], {
    cwd: svc.cwd,
    env: svc.env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  child.stdout.on('data', (chunk) => {
    process.stdout.write(`[${svc.name}] ${chunk}`);
  });
  child.stderr.on('data', (chunk) => {
    process.stderr.write(`[${svc.name}] ${chunk}`);
  });
  child.on('exit', (code, signal) => {
    console.error(`[RENDER-START] ${svc.name} exited (code=${code}, signal=${signal})`);
    if (svc.name === 'GATEWAY') {
      shutdown(code || 1);
    }
  });

  children.push(child);
  return child;
}

let shuttingDown = false;
function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    try {
      child.kill('SIGTERM');
    } catch {
      // ignore
    }
  }
  setTimeout(() => process.exit(exitCode), 1000);
}

process.on('SIGTERM', () => shutdown(0));
process.on('SIGINT', () => shutdown(0));

for (const svc of internalServices) {
  startService(svc);
}
startService(gatewayService);
