# 生产镜像：Next 15 standalone + Postgres（compose 提供）
#
# 说明：
# - 仓库 .npmrc 把 script-shell 固定为 Windows cmd.exe，Linux 构建必须显式 --script-shell=/bin/sh
# - 运行产物只保留 .next/standalone + static + drizzle 迁移目录 + 启动脚本
# - 数据库连接由 DATABASE_URL 决定；启动顺序在 scripts/start.sh（等待库 → 迁移/种子由应用启动钩子执行）

FROM node:22-bookworm-slim AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

FROM base AS deps
COPY package.json package-lock.json .npmrc ./
RUN npm ci --script-shell=/bin/sh --no-audit --no-fund

FROM base AS builder
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NODE_ENV=production
RUN npm run build --script-shell=/bin/sh

FROM base AS runner
ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

RUN groupadd --system --gid 1001 nodejs \
  && useradd --system --uid 1001 --gid nodejs nextjs

COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
# 迁移目录：应用启动钩子与 npm run db:migrate 共用
COPY --from=builder --chown=nextjs:nodejs /app/drizzle ./drizzle
COPY --from=builder --chown=nextjs:nodejs /app/scripts/start.sh ./scripts/start.sh
COPY --from=builder --chown=nextjs:nodejs /app/scripts/wait-for-db.mjs ./scripts/wait-for-db.mjs
COPY --from=builder --chown=nextjs:nodejs /app/scripts/migrate.mjs ./scripts/migrate.mjs
RUN chmod +x ./scripts/start.sh

USER nextjs
EXPOSE 3000

HEALTHCHECK --interval=15s --timeout=5s --start-period=25s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["./scripts/start.sh"]
