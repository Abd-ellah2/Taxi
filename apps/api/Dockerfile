# Multi-stage Production Dockerfile for Red Sea Mobility API (Express + Socket.io + Prisma)
FROM node:20-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json ./
COPY apps/api/package.json ./apps/api/package.json
COPY prisma ./prisma
COPY tsconfig.base.json ./

RUN npm ci --workspace=apps/api --include-workspace-root
COPY apps/api ./apps/api
RUN npx prisma generate
RUN npm run build:api

FROM node:20-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production

RUN addgroup -g 1001 -S nodejs && adduser -S apiuser -u 1001
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/apps/api/dist ./apps/api/dist
COPY --from=builder /app/apps/api/package.json ./apps/api/package.json
COPY --from=builder /app/prisma ./prisma

RUN mkdir -p /app/.vault_permits && chown -R apiuser:nodejs /app/.vault_permits
USER apiuser

EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:${PORT:-4000}/health || exit 1

CMD ["sh", "-c", "npx prisma migrate deploy && if [ \"$SEED_ON_BOOT\" = \"true\" ]; then npx tsx prisma/seed.ts; fi && node apps/api/dist/server.js"]
