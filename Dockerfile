# YeStrading no modo SaaS: um processo Node (API + WebSocket + front compilado).
# Banco: Postgres via DATABASE_URL. Arquivos (screenshots): volume em /data.
# Uma instância só: os pregões em andamento vivem na memória do processo (ver docs/deploy.md).

FROM node:22-slim AS build
WORKDIR /app
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=1 PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
RUN corepack enable
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/bot/package.json packages/bot/
COPY packages/engine/package.json packages/engine/
COPY packages/coach/package.json packages/coach/
COPY packages/shared/package.json packages/shared/
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm --filter @yestrading/web build

FROM node:22-slim
WORKDIR /app/apps/server
ENV NODE_ENV=production YES_MODE=saas HOST=0.0.0.0 PORT=8080 YES_DATA_DIR=/data
COPY --from=build /app /app
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "--import", "tsx", "src/main.ts"]
