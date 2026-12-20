# 生产镜像：Next 15 standalone + Postgres（compose 提供）
#
# 说明：
# - 仓库根 .npmrc 的 script-shell 指向 Windows cmd.exe（本机开发需要）。容器内所有 npm 调用
#   （含依赖生命周期脚本）必须走 POSIX shell，否则 npm 以 enoent 失败 —— 发布阻塞项。
#   处理方式：.npmrc 已从构建上下文排除（.dockerignore），deps 与 builder 两阶段各自生成 POSIX 版，
#   因为 builder 的 `COPY . .` 会重新带入仓库根文件，只在 deps 阶段重写会被覆盖。
# - Windows 检出可能带 CRLF：构建与运行前统一去 CR，并补执行位，避免 "bad interpreter"。
# - 运行产物只保留 .next/standalone + static + drizzle 迁移目录 + 启动脚本。

FROM node:22-bookworm-slim AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
# 时区口径：夜间守卫（23:00–06:00）与所有 getHours() 判定都按 Asia/Shanghai。
# Node 22 自带 ICU 时区库，TZ 即可生效；再装 tzdata 兜底系统工具，安装失败不阻断构建。
ENV TZ=Asia/Shanghai
RUN apt-get update \
  && apt-get install -y --no-install-recommends tzdata \
  && rm -rf /var/lib/apt/lists/* \
  || echo 'tzdata 安装失败，回退到 Node 内置 ICU 时区数据（TZ 仍然生效）'

FROM base AS deps
# .npmrc 不在构建上下文内（见 .dockerignore），容器内自行生成 POSIX 版
COPY package.json package-lock.json ./
RUN printf 'script-shell=/bin/sh\n' > .npmrc \
  && npm ci --no-audit --no-fund

FROM base AS builder
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NODE_ENV=production
# COPY . . 之后重新生成 POSIX .npmrc（防止仓库根 Windows 版被带入或被缓存层覆盖），
# 再去 CRLF（Windows 检出）并构建
RUN printf 'script-shell=/bin/sh\n' > .npmrc \
  && sed -i 's/\r$//' scripts/start.sh scripts/wait-for-db.mjs scripts/migrate.mjs \
  && npm run build

FROM base AS runner
ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

RUN groupadd --system --gid 1001 nodejs \
  && useradd --system --uid 1001 --gid nodejs nextjs

COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
# drizzle-orm 会被打进 server bundle，但 scripts/migrate.mjs 在运行时直接 import，
# standalone 不会自动拷贝（已实测 ERR_MODULE_NOT_FOUND）；drizzle-orm 无运行时依赖，单独补一份即可。
COPY --from=builder --chown=nextjs:nodejs /app/node_modules/drizzle-orm ./node_modules/drizzle-orm
# 迁移目录：容器启动前 scripts/migrate.mjs 与应用运行时共用
COPY --from=builder --chown=nextjs:nodejs /app/drizzle ./drizzle
COPY --from=builder --chown=nextjs:nodejs /app/scripts/start.sh ./scripts/start.sh
COPY --from=builder --chown=nextjs:nodejs /app/scripts/wait-for-db.mjs ./scripts/wait-for-db.mjs
COPY --from=builder --chown=nextjs:nodejs /app/scripts/migrate.mjs ./scripts/migrate.mjs
# LA-4 Docker 复测脚本：容器内无宿主机 Node 时用 `docker compose exec app node scripts/verify/la4-docker.mjs`
COPY --from=builder --chown=nextjs:nodejs /app/scripts/verify/la4-docker.mjs ./scripts/verify/la4-docker.mjs
# 非 root 运行：脚本去 CRLF、补执行位；standalone 运行期需要可写的 .next/cache
RUN sed -i 's/\r$//' scripts/start.sh scripts/wait-for-db.mjs scripts/migrate.mjs \
  && chmod +x scripts/start.sh \
  && mkdir -p .next/cache \
  && chown -R nextjs:nodejs .next

USER nextjs
EXPOSE 3000

HEALTHCHECK --interval=15s --timeout=5s --start-period=25s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["./scripts/start.sh"]
