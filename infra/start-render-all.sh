#!/bin/sh
set -e

export AUTH_SERVICE_URL="http://127.0.0.1:5001"
export COMMERCE_SERVICE_URL="http://127.0.0.1:5002"
export MEASUREMENT_SERVICE_URL="http://127.0.0.1:5003"
export GATEWAY_PORT="${PORT:-10000}"

echo "[Render All-in-One] Starting auth-service (:5001), commerce-service (:5002), measurement-service (:5003)..."
PORT=5001 AUTH_SERVICE_PORT=5001 node /app/services/auth-service/dist/server.js &
PORT=5002 COMMERCE_SERVICE_PORT=5002 node /app/services/commerce-service/dist/server.js &
PORT=5003 MEASUREMENT_SERVICE_PORT=5003 node /app/services/measurement-assistant-service/dist/server.js &

sleep 2
echo "[Render All-in-One] Starting api-gateway on :${GATEWAY_PORT}..."
exec node /app/services/api-gateway/dist/server.js
