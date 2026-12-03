#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="$ROOT_DIR/.env"

if [ ! -f "$ENV_FILE" ] && [ -f "$ROOT_DIR/.env.example" ]; then
  cp "$ROOT_DIR/.env.example" "$ENV_FILE"
  echo "[wAi] Created .env from .env.example"
fi

# Automatically initialize strong distinct local secrets in .env when missing or placeholder
node -e '
const fs = require("node:fs");
const crypto = require("node:crypto");
const envPath = process.argv[1];
const placeholders = new Set([
  "",
  "change-me-to-a-strong-random-secret",
  "change-me-to-a-different-strong-kms-key",
  "wai-local-hmac-secret-2026",
  "wai-local-kms-key-2026",
  "secret",
  "password",
]);
const weak = (v) => !v || v.length < 24 || placeholders.has(v);
const raw = fs.existsSync(envPath) ? fs.readFileSync(envPath, "utf8") : "";
const lines = raw ? raw.split(/\r?\n/) : [];
let authIdx = -1, authVal = "", kmsIdx = -1, kmsVal = "";
lines.forEach((l, i) => {
  const m1 = l.match(/^\s*WAI_AUTH_SECRET=(.*)$/);
  if (m1) { authIdx = i; authVal = m1[1].trim(); }
  const m2 = l.match(/^\s*WAI_KMS_KEY=(.*)$/);
  if (m2) { kmsIdx = i; kmsVal = m2[1].trim(); }
});
let changed = false;
if (weak(authVal)) {
  authVal = crypto.randomBytes(32).toString("hex");
  if (authIdx >= 0) lines[authIdx] = `WAI_AUTH_SECRET=${authVal}`; else lines.push(`WAI_AUTH_SECRET=${authVal}`);
  changed = true;
}
if (weak(kmsVal) || kmsVal === authVal) {
  do { kmsVal = crypto.randomBytes(32).toString("hex"); } while (kmsVal === authVal);
  if (kmsIdx >= 0) lines[kmsIdx] = `WAI_KMS_KEY=${kmsVal}`; else lines.push(`WAI_KMS_KEY=${kmsVal}`);
  changed = true;
}
if (changed) {
  fs.writeFileSync(envPath, lines.join("\n") + "\n", { encoding: "utf8", mode: 0o600 });
  console.log("[wAi] 已为本机自动生成独立安全密钥并保存至 .env（无需手动记忆）");
}
' "$ENV_FILE"

# Load .env entries without overriding already-set OS/ops environment variables
while IFS= read -r line || [ -n "$line" ]; do
  [[ "$line" =~ ^[[:space:]]*# ]] && continue
  if [[ "$line" =~ ^[[:space:]]*([A-Za-z_][A-Za-z0-9_]*)=(.*)$ ]]; then
    key="${BASH_REMATCH[1]}"
    val="${BASH_REMATCH[2]}"
    val="${val%$'\r'}"
    if [ -n "$val" ] && [ -z "${!key:-}" ]; then
      export "$key=$val"
    fi
  fi
done < "$ENV_FILE"

if [ ! -d "$ROOT_DIR/server/node_modules" ] || [ ! -d "$ROOT_DIR/web/node_modules" ]; then
  echo "[wAi] Installing dependencies..."
  npm --prefix "$ROOT_DIR/server" install
  npm --prefix "$ROOT_DIR/web" install
fi

if [ "${1:-}" = "--dev" ]; then
  echo "[wAi] Starting in development mode (Server: ${WAI_PORT:-3800}, Web: 5178)..."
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
