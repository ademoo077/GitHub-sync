# syntax=docker/dockerfile:1.7
FROM node:26-alpine AS builder
WORKDIR /app
COPY package.json package-lock.json* ./
RUN if [ -f package-lock.json ]; then npm ci --no-audit --no-fund; else npm install --no-audit --no-fund; fi
COPY . .
RUN npm run build

FROM node:26-alpine AS runner
RUN apk add --no-cache git openssh-client docker-cli docker-cli-compose bash curl
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000

COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/package-lock.json* ./
RUN if [ -f package-lock.json ]; then npm ci --omit=dev --no-audit --no-fund; else npm install --omit=dev --no-audit --no-fund; fi \
  && mkdir -p /app/.git-sync-workspaces \
  && chown -R 1000:1000 /app

COPY --from=builder --chown=1000:1000 /app/dist ./dist
COPY --from=builder --chown=1000:1000 /app/server.ts ./server.ts
COPY --from=builder --chown=1000:1000 /app/server ./server
COPY --from=builder --chown=1000:1000 /app/tsconfig.json ./tsconfig.json

# Sécurité : exécution en utilisateur non-root (UID 1000).
# ATTENTION Docker socket : si /var/run/docker.sock est monté, utilisez docker-socket-proxy
# ou un groupe GID dédié en lecture seule plutôt qu'un montage direct root en production.
USER 1000:1000
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD curl -fsS http://127.0.0.1:3000/api/health >/dev/null || exit 1
CMD ["npm", "start"]
