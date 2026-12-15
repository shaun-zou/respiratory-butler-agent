#!/usr/bin/env bash
#
# 启动脚本（Docker CMD 与本地 staging 共用）。
#
# 顺序：等待数据库 → 启动 Next（迁移与可选种子由 src/instrumentation.ts 在进程启动时执行）
# - DATABASE_URL 存在 → postgres；否则 PGlite（本地默认）
# - DB_AUTO_MIGRATE=0 关闭启动迁移（改为 npm run db:migrate 显式执行）
# - DB_AUTO_SEED=1 空库写入 30 夜示例种子（示例数据，待审核）

set -euo pipefail
cd "$(dirname "$0")/.."

echo "[start] APP_VERSION=${APP_VERSION:-unknown} PORT=${PORT:-3000} NODE_ENV=${NODE_ENV:-development}"
if [ -n "${DATABASE_URL:-}" ]; then
  echo "[start] 驱动：postgres（${DATABASE_URL%%\?*}）"
else
  echo "[start] 驱动：pglite（数据目录 ${PGLITE_DIR:-./.pglite}）"
fi
echo "[start] 启动迁移：DB_AUTO_MIGRATE=${DB_AUTO_MIGRATE:-1}；启动种子：DB_AUTO_SEED=${DB_AUTO_SEED:-0}"

node scripts/wait-for-db.mjs

if [ -f server.js ]; then
  # standalone 产物（Docker 镜像内）
  exec node server.js
fi

# 本地仓库：未构建 standalone 时用 next start
exec ./node_modules/.bin/next start -p "${PORT:-3000}"
