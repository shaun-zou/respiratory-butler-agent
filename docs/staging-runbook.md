# Staging 运行手册（0.2.0 · 阶段 1–2）

面向「先验证再开发」的工程准备阶段：把 0.2.0 变成可 staging 验证的环境。
本手册覆盖部署、迁移、种子、回滚、日志、健康检查与无 Docker 替代路径。

> 本阶段**不改** guard 确定性语义、阈值取值与 SA/AR 话术，也不接真实 LLM；
> 验证对象是已发布的确定性模板路径。

## 1. 运行形态

| 形态 | 数据库 | 启动方式 | 用途 |
| --- | --- | --- | --- |
| 本地默认 | PGlite（进程内 Postgres，`./.pglite`） | `npm run dev` / `npm run build && npm start` | 开发与测试，免 Docker |
| 本地显式 Postgres | 任意 Postgres（`DATABASE_URL`） | `scripts/start.sh` | 验证驱动与迁移 |
| staging 编排 | postgres:16 容器 | `docker compose up -d --build` | 部署包验收、六流程干跑 |

驱动选择优先级：显式入参 > `DB_DRIVER` > `DATABASE_URL`（有则 postgres）> 默认 PGlite。
两种驱动共用同一份 `drizzle/` 迁移与同一套查询，schema 语义完全一致。

## 2. 环境变量

见仓库根 `.env.example`。关键项：

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `DATABASE_URL` | 空 | 设置即切到 Postgres；留空用 PGlite |
| `APP_VERSION` | `0.2.0` | 页脚/导出/埋点展示用（`src/lib/version.ts` 为唯一来源） |
| `PORT` | `3000` | standalone `server.js` 与 `next start` 共用 |
| `DB_AUTO_MIGRATE` | `1` | 启动时执行 drizzle 迁移；`0` 关闭 |
| `DB_AUTO_SEED` | `0` | 空库写入 30 夜示例种子（示例数据，待审核） |
| `PGLITE_DIR` | `./.pglite` | PGlite 数据目录，仅 pglite 驱动生效 |
| `APP_NOW` | 空 | 固定「现在」用于可复现干跑，如 `2026-03-11T12:00:00` |
| `DB_WAIT_TIMEOUT_MS` | `60000` | `scripts/start.sh` 等待数据库的上限 |

## 3. 部署（Docker Compose）

前置：Docker Engine 24+ 与 compose v2。

```bash
cp .env.example .env          # 按需改端口/口令；.env 已被 .gitignore 忽略
docker compose up -d --build
docker compose ps             # 等 postgres 与 app 都变 healthy
curl -s localhost:3000/api/health
```

启动顺序由编排保证：

1. `postgres` 健康检查 `pg_isready` 通过；
2. `app` 执行 `scripts/start.sh` → `node scripts/wait-for-db.mjs` 重试连库；
3. `DB_AUTO_MIGRATE=1` 时启动前执行 `node scripts/migrate.mjs`（与 `npm run db:migrate` 同一份 `drizzle/` 迁移）；
4. `exec node server.js` 起 standalone 服务；`DB_AUTO_SEED=1` 时首次数据库访问会写入 30 夜示例种子；
5. 容器健康检查轮询 `GET /api/health`（200 = 迁移已生效且能读 `telemetry_segments`）。

镜像要点：多阶段构建，运行层只保留 `.next/standalone` + `.next/static` + `drizzle/` + 两个启动脚本；
非 root 用户 `nextjs` 运行；`.dockerignore` 排除 `node_modules`、`.next`、`.pglite*`、`.env`。

> 构建期必须给 npm 传 `--script-shell=/bin/sh`：仓库 `.npmrc` 把 `script-shell` 固定成了 Windows `cmd.exe`。

## 4. 迁移

```bash
# staging（对 compose 里的库）
DATABASE_URL=postgresql://breath:breath_staging_pw@127.0.0.1:5432/breath npm run db:migrate

# 本地 PGlite
npm run db:migrate -- --pglite --data-dir ./.pglite

# 迁移 + 空库种子
DATABASE_URL=... npm run db:migrate -- --seed
```

- 迁移文件在 `drizzle/`，drizzle 迁移表去重，**可重复执行**；
- 连不上目标库时 CLI 以非 0 退出，可直接用于 CI/启动脚本判失败；
- 应用启动钩子默认也会迁移；如果希望「迁移与启动解耦」，设 `DB_AUTO_MIGRATE=0`，由发布流水线单独跑上面的命令。

## 5. 种子

种子 = 30 夜确定性模拟数据（含漏气、断连、补传、脏数据、样本不足、机型不支持与 1 段白天补觉），
用于 UI 与场景验证，**标注「示例数据，待审核」**，不得当作临床依据对外。

```bash
npm run seed                                  # 本地 PGlite 写种子
DB_AUTO_SEED=1 docker compose up -d --build   # staging 空库自动种子
DATABASE_URL=... npm run db:migrate -- --seed # 迁移后按需种子
```

`ensureSeeded` 以 `telemetry_segments` 是否有数据为判据：已有数据一律跳过，不会覆盖导入的真实格式数据。

## 6. 回滚

三个层次，按影响面从小到大：

1. **应用回滚**：`docker compose down` 后用上一版镜像重新 `up -d`（镜像按 `APP_VERSION` 打 tag）。
   本阶段迁移只做加法（新增表/索引），旧版本向前兼容，可直接回退镜像。
2. **数据库快照回滚**：
   ```bash
   docker compose exec -T postgres pg_dump -U breath -d breath -Fc > backup-$(date +%Y%m%d-%H%M).dump
   docker compose exec -T postgres pg_restore -U breath -d breath --clean --if-exists < backup.dump
   ```
   即「先快照再发布」：每次发布前执行一次 dump，回滚时先停 app，再 restore，最后起旧镜像。
3. **数据回退（仅导入场景）**：同夜重复导入是整夜替换语义，回退方式为「重新导入上一版文件」，
   不需要手工删行；不要直接对 `telemetry_segments` 做部分删除，否则会破坏治疗夜口径。

## 7. 日志

```bash
docker compose logs -f app          # 应用日志（含 [db] 启动初始化、[import] 报告）
docker compose logs -f postgres     # 数据库日志
docker compose logs --tail=200 app
```

应用侧关键日志前缀：

- `[db] 启动初始化完成 / 失败`：迁移与种子结果；
- `[db] 种子：已写入/跳过`：`DB_AUTO_SEED=1` 时的判据结果；
- `[start] 数据库就绪（第 N 次探测）`：等待库的就绪过程；
- `[start] 40xx`：端口占用或启动失败，检查 `PORT` 与编排映射。

## 8. 健康检查与冒烟

```bash
curl -s localhost:3000/api/health | jq
# { status: "ok", version, ruleVersion, db: { driver: "postgres", ok: true, segments: N, latencyMs } }
```

- 200：迁移已生效（能查 `telemetry_segments`）、连接池可用；
- 503：`db.ok=false` 且给出 `error`，容器会被 compose 标为 unhealthy；
- 健康检查**只读**，不会触发种子，空库保持为空，便于导入链路验收。

六条关键流程的 HTTP 冒烟见 `docs/validation-dry-run.md` 与 `npm run smoke`。

## 9. 无 Docker 的替代路径

沙箱/CI 往往没有 Docker（本环境即如此），按下面任一路径验证，结论等价性已在
`docs/validation-dry-run.md` 记录：

1. **嵌入式 Postgres（推荐，最接近生产）**：`npm run verify:pg` 会用 `embedded-postgres`
   在 `.pg-verify/` 拉起真实 PostgreSQL 18，执行迁移 + 种子 + 查询校验；
   `npm run staging:dry-run` 会按 staging 方式起 standalone 服务、导入样例并跑六流程冒烟。
2. **本机已有 Postgres**：设置 `DATABASE_URL` 后直接 `npm run db:migrate` + `npm start`。
3. **PGlite**：不设 `DATABASE_URL`，用于验证业务路径；**不能**验证 node-postgres 驱动、连接池与容器网络。

已知限制（无 Docker 时）：镜像构建层（`npm ci` 产物、standalone 拷贝、非 root 运行、
容器健康检查指令）无法在本环境执行，只能静态审查；`docker compose` 的 depends_on 就绪顺序
以 `wait-for-db.mjs` + compose healthcheck 双重保障，需在具备 Docker 的机器上复跑一次确认。

## 10. 排障速查

| 现象 | 可能原因 | 处理 |
| --- | --- | --- |
| app 一直 unhealthy，日志 `等待数据库：ECONNREFUSED` | Postgres 未就绪或口令错 | 检查 `docker compose logs postgres`；核对 `DATABASE_URL` 口令 |
| `/api/health` 503 且 `relation "telemetry_segments" does not exist` | 迁移未执行 | `DB_AUTO_MIGRATE=1` 重启，或手动 `npm run db:migrate` |
| 晨间报告 404/空 | 库中无数据且 `DB_AUTO_SEED=0` | 导入样例：`npm run import:telemetry -- samples/telemetry/30-nights.json` |
| 导入报 `DUPLICATE_SEGMENT` | 文件内幂等键重复 | 上游去重后重导；不要改库绕过 |
| 导入报 `VALUE_INCONSISTENT` | `usage_minutes` 明显超过段时长 | 核对设备导出字段；容差为 5%（不少于 5 分钟） |
| 页面日期与预期不符 | 未设 `APP_NOW` | 干跑时设 `APP_NOW=2026-03-11T12:00:00` |
