FROM node:22-alpine AS builder
WORKDIR /app

COPY server/package*.json ./server/
COPY web/package*.json ./web/
RUN npm --prefix server ci || npm --prefix server install
RUN npm --prefix web ci || npm --prefix web install

COPY server ./server
COPY web ./web
RUN npm --prefix server run build && npm --prefix web run build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
ENV WAI_PORT=3800
ENV WAI_HOST=0.0.0.0

COPY server/package*.json ./server/
RUN npm --prefix server install --omit=dev
COPY --from=builder /app/server/dist ./server/dist
COPY --from=builder /app/web/dist ./web/dist
COPY .env.example ./.env.example

EXPOSE 3800
VOLUME ["/app/data", "/models"]
CMD ["node", "server/dist/index.js"]
