#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if [ ! -f "$ROOT_DIR/.env" ] && [ -f "$ROOT_DIR/.env.example" ]; then
  cp "$ROOT_DIR/.env.example" "$ROOT_DIR/.env"
  echo "[wAi] Created .env from .env.example"
fi

if [ ! -d "$ROOT_DIR/server/node_modules" ] || [ ! -d "$ROOT_DIR/web/node_modules" ]; then
  echo "[wAi] Installing dependencies..."
  npm --prefix "$ROOT_DIR/server" install
  npm --prefix "$ROOT_DIR/web" install
fi

if [ "${1:-}" = "--dev" ]; then
  echo "[wAi] Starting in development mode (Server: 3800, Web: 5178)..."
  npm --prefix "$ROOT_DIR/server" run dev &
  SERVER_PID=$!
  trap 'kill $SERVER_PID 2>/dev/null || true' EXIT
  npm --prefix "$ROOT_DIR/web" run dev
else
  if [ ! -f "$ROOT_DIR/server/dist/index.js" ] || [ ! -f "$ROOT_DIR/web/dist/index.html" ]; then
    echo "[wAi] Building server and web..."
    npm --prefix "$ROOT_DIR/server" run build
    npm --prefix "$ROOT_DIR/web" run build
  fi
  echo "[wAi] Starting unified workspace at http://127.0.0.1:${WAI_PORT:-3800}"
  cd "$ROOT_DIR/server"
  exec node dist/index.js
fi
