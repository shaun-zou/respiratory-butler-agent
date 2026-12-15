# v0.2.1 发布说明（staging 验证环境与部署包）

- 发布类型：验证就绪里程碑（工程能力），**不改业务口径**
- 基线：`v0.2.0`（`9d0959d`）→ staging 分支 `af638ed`
- 合并方式：`main` 快进至 `af638ed`（先 `feat/mvp-phase1-chat-pipeline` 至 `9d0959d`，再 `feat/staging-validation` 至 `af638ed`）
- 应用内 `APP_VERSION` 与 `RULE_VERSION` 保持不变（`0.2.0` / `v2`）：本版不改变任何对外文案、阈值与判定语义，版本差异只体现在部署与验证能力

## 1. 0.2.0 口径统一（本版原样承接）

v0.2.0 的 9 项裁决（Q1–Q9）在本版保持不变，未做任何回退：

- 三档标签统一「建议处理」，「需行动」退出对外输出；
- 夜间极简出口固定「换个说法 / 转人工」，仅连续 3 次未命中才用「明早联系顾问 / 就医」；
- PG-06 六项与首页五项并轨（第 6 项「智能交互」，转人工不计入）；
- 移除语音入口与置灰占位，AC-20 拆为无障碍与语音两项（语音 M3）；
- SA-5 区分服务/非服务时段，对外只说「约 3 分钟」；
- 复诊材料 A4/16mm/9pt、目标 1–2 页，仅脱敏、无「显示全名」开关；
- 免责浮层不强制勾选；
- AR-09 夜间不穿透，按 LA-3 静默只落库；
- 睡前清单对外 3 条（3 组 5 检查点）。

详见 [CHANGELOG](./CHANGELOG.md) 与 [口径裁决-M1](./口径裁决-M1.md)。

## 2. staging 部署能力

### 2.1 Postgres 运行时

- `DATABASE_URL` 存在即切到 node-postgres；留空仍用 PGlite（本地默认，免 Docker）。
- 驱动优先级：显式入参 > `DB_DRIVER` > `DATABASE_URL` > 默认 PGlite；两种驱动共用同一份 `drizzle/` 迁移与查询。
- 启动迁移/种子可选：`DB_AUTO_MIGRATE`（默认开）、`DB_AUTO_SEED`（默认关；空库写 30 夜示例种子，已有数据不覆盖）。
- 迁移入口：仓库侧 `npm run db:migrate`；容器内 `scripts/migrate.mjs`（启动前执行，纯 JS）。

### 2.2 Docker 部署包

- `Dockerfile`：Next standalone 多阶段构建，运行层只带 `.next/standalone` + `.next/static` + `drizzle/` + 启动脚本，非 root 用户运行。
- `docker-compose.yml`：`app` + `postgres:16`，`pg_isready` 与 `GET /api/health` 双健康检查，`depends_on: service_healthy`。
- `.env.example`：`DATABASE_URL`、`APP_VERSION`、`PORT` 及驱动/启动开关。
- `scripts/start.sh`：等待数据库 → 迁移 → standalone 启动；`scripts/wait-for-db.mjs` 负责重试连库。
- 健康检查：`GET /api/health` 返回 200（驱动、迁移可用、段数、规则版本）或 503（附错误原因）。

### 2.3 真实格式遥测导入

- 命令：`npm run import:telemetry -- <file.json|file.csv>`，支持 `--dry-run`、`--skip-errors`、`--format`。
- 字段对齐 `telemetry_segments`（FD-01~FD-21），不可用值只能写 `unsupported` / `parse_error`，**禁止 0 冒充缺失**。
- 逐行校验：必填、数值、时序、`usage_minutes` 自洽、文件内重复幂等键；错误行默认不写库。
- DQ 分档沿用 `rules/quality`（A/B/C/D），补觉段（`is_nap`）单独定级，不拖累治疗夜。
- 幂等：以「设备 + 治疗夜」整夜替换——内容一致跳过、内容变化先删后插（事务内），避免残留旧段污染治疗夜口径。
- 样例：`samples/telemetry/30-nights.json|csv`（30 夜 / 87 段，标注「示例数据，待审核」）。

## 3. 验证包

- [docs/validation/user-validation-kit.md](./validation/user-validation-kit.md)：用户侧验证清单与操作脚本。
- [docs/validation/compliance-review-pack.md](./validation/compliance-review-pack.md)：合规评审材料与证据索引。
- [docs/staging-runbook.md](./staging-runbook.md)：部署 / 迁移 / 种子 / 回滚 / 日志 / 无 Docker 替代路径。
- [docs/telemetry-import.md](./telemetry-import.md)：导入格式、校验规则、幂等策略与限制。
- [docs/validation-dry-run.md](./validation-dry-run.md)：干跑结果、六流程结论、问题清单与严重级别。

## 4. 验证结果

| 项 | 结果 |
| --- | --- |
| `npm run verify:pg`（真实 PostgreSQL 18.7） | 5/5：迁移建表、重复迁移、种子、治疗夜口径、`seg_idem` 唯一索引 |
| 六流程 HTTP 冒烟（真实 PG + standalone + 导入数据） | 6/6：晨报 / 夜间应答 / 转人工 / 复诊材料 / 流失预警 / 配对+睡前准备 |
| 导入幂等 | 同文件二次导入、JSON→CSV 跨格式导入均跳过 30 夜 |
| `npm test` | 1537 个断言全通过（95 个测试文件） |
| `npm run acceptance` | P0 通过；AC-16~AC-28 可执行项通过率 100% |
| `npm run e2e` | 6/6 |
| `npm run typecheck` / `npm run build` | 0 error / 成功 |

## 5. 升级与回滚

- 升级：`docker compose up -d --build`；启动脚本自动等待数据库并执行迁移（迁移只做加法，向后兼容）。
- 回滚：停 app → 用上一镜像启动；数据库按 `docs/staging-runbook.md` §6 的 dump/restore 流程恢复快照。
- 导入回退：重新导入上一版文件（整夜替换语义），不要手工部分删行。

## 6. 已知限制

1. 本环境无 Docker：镜像构建与 `docker compose up` 未实机执行，仅做静态审查并以 standalone 生产形态实跑；需在有 Docker 的机器复跑一次（`npm run smoke -- --base ...` 可直接复用断言）。
2. 导入与报告链路绑定单设备 `SEED_DEVICE_SN`（MVP 单用户模型），多设备需拆文件并待后续参数化。
3. 厂商真实导出的字段命名与分隔约定（`alarm_codes`、`position` 形态）待与数据/设备负责人确认。
4. `usage_minutes` 允许 5%（不少于 5 分钟）超段时长容差，属工程折中，待数据负责人确认。
5. AR-09 夜间是否穿透、SA-5 服务时段与等待口径、坐席时段等仍为「示例数据，待审核」，需医学/合规确认。
6. 本版不接真实 LLM，仅验证已发布的确定性模板与降级路径；语音能力仍在 M3。
7. 已知问题清单共 9 项，无 P0/P1，详见 `docs/validation-dry-run.md` §4。
