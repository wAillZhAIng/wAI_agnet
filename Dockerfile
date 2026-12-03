# Stage 1: Reproducible TypeScript / Vue3 Build
FROM node:24-alpine AS builder
WORKDIR /app

COPY server/package.json server/package-lock.json ./server/
COPY web/package.json web/package-lock.json ./web/
RUN npm --prefix server ci --ignore-scripts
RUN npm --prefix web ci --ignore-scripts

COPY server ./server
COPY web ./web
RUN npm --prefix server run build && npm --prefix web run build

# Stage 2: Minimal Hardened Production Runtime (Non-Root, Healthcheck)
# Note: llama-server binary is NOT bundled inside this Alpine image.
# For local GGUF inference, run llama-server or Ollama on the host (or a dedicated GPU container)
# and connect via host.docker.internal or an admin-approved intranet endpoint.
FROM node:24-alpine
WORKDIR /app

ENV NODE_ENV=production
ENV WAI_PORT=3800
ENV WAI_HOST=0.0.0.0

COPY server/package.json server/package-lock.json ./server/
RUN npm --prefix server ci --omit=dev --ignore-scripts && npm cache clean --force
COPY --from=builder /app/server/dist ./server/dist
COPY --from=builder /app/web/dist ./web/dist
COPY .env.example ./.env.example

RUN mkdir -p /app/data/uploads /models && chown -R node:node /app/data /models
USER node

EXPOSE 3800
VOLUME ["/app/data", "/models"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.WAI_PORT || 3800) + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "server/dist/index.js"]
