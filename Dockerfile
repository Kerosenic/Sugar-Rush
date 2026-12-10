# syntax=docker/dockerfile:1
# Single image: static SvelteKit frontend build plus the Node backend (TypeScript runs directly on Node 24, no compile step)

FROM node:24-bookworm-slim AS web
WORKDIR /app
RUN npm i -g pnpm@11.27.0
COPY web/package.json web/pnpm-lock.yaml web/pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY web/ ./
RUN pnpm build

FROM node:24-bookworm-slim AS deps
WORKDIR /app
RUN npm i -g pnpm@11.27.0
COPY server/package.json server/pnpm-lock.yaml ./
RUN pnpm install --prod --frozen-lockfile

FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000 \
    CANDY_DB=/data/candy.db \
    CANDY_PUBLIC=/app/public

COPY --from=deps /app/node_modules ./node_modules
COPY server/package.json ./
COPY server/src ./src
COPY server/scripts/hash-password.ts ./scripts/hash-password.ts
COPY --from=web /app/build ./public

RUN mkdir -p /data && chown -R node:node /data /app
USER node
EXPOSE 3000
VOLUME ["/data"]

HEALTHCHECK --interval=10s --timeout=3s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "src/index.ts"]
