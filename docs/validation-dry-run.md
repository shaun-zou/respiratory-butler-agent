# Staging 干跑报告（0.2.0 · 阶段 4）

日期：2026-12-15 ｜ 分支：`feat/staging-validation` ｜ 版本：0.2.0（`RULE_VERSION v2`）
目标：验证「真实 Postgres + 生产运行形态 + 导入的真实格式数据」能否跑通六条关键流程。
本轮不接真实 LLM，只走已发布的确定性模板路径；不改规则语义、阈值与话术。

## 1. 环境与替代方案

| 项 | 本环境 | 说明 |
| --- | --- | --- |
| Docker / compose | ❌ 不可用（`docker: command not found`） | 镜像构建、compose 编排无法实机执行 |
| PostgreSQL | ✅ 真实 PG 18.7（`embedded-postgres`，本机进程，端口 55433） | 与 compose 里 postgres:16 同协议同 SQL |
| 应用运行形态 | ✅ Next standalone（`.next/standalone/server.js`）经 `scripts/start.sh` 启动 | 与 Docker CMD 完全一致 |
| 端口 | 应用 3127 ｜ PG 55433 | 避免与本机 3000 冲突 |
| 时间锚点 | `APP_NOW=2026-03-11T12:00:00`（数据末端对齐 2026-03-11） | 保证可复现 |
| 数据 | `samples/telemetry/30-nights.json`（示例数据，待审核） | `DB_AUTO_SEED=0`，库中数据全部来自导入链路 |

复现命令：

```bash
npm ci --script-shell=/bin/bash
npm run build --script-shell=/bin/bash
npm run staging:dry-run         # 起 PG → 迁移 → 导入×2 → start.sh 起服务 → 健康检查 → 六流程
```

## 2. 编排步骤结果（5/5）

| 步骤 | 结果 | 证据 |
| --- | --- | --- |
| 准备：真实 Postgres 实例 | ✅ | PostgreSQL 18.7 @ 55433，库 `breath_staging` |
| 迁移：`npm run db:migrate` | ✅ | public 下 15 张表（14 业务表 + 迁移元数据） |
| 导入：首次导入 30 夜样例 | ✅ | 新增 30 夜 / 替换 0 / 跳过 0；写入 87 段 |
| 导入：同夜重复导入幂等 | ✅ | 新增 0 / 替换 0 / 跳过 30；写入 0 段 |
| 健康检查：`GET /api/health` | ✅ | 200，`driver=postgres`，`segments=87`，`ruleVersion=v2` |

补充验证（`npm run verify:pg`，同样跑在真实 PG）：迁移建表 ✅、重复迁移安全 ✅、种子 30 夜 ✅、
治疗夜口径查询 ✅、`seg_idem` 唯一索引拦截重复段 ✅（5/5）。

导入后的 DQ 分布：`A=26 / B=1 / C=1 / D=2`，与 `--dry-run` 预检一致；补觉段单独定级，未并入治疗夜统计。

## 3. 六条关键流程（6/6）

| # | 流程 | 接口 | 结果 | 关键断言 |
| --- | --- | --- | --- | --- |
| ① | 晨间报告 | `GET /api/reports/morning` | ✅ 26ms | `nightDate=2026-03-11`、`branch=normal`、样本 11 晚、`ruleVersion=v2` |
| ② | 夜间应答 | `POST /api/night/answer` | ✅ 25ms | 极简正文 3 句；出口固定「重新描述 / 转人工」；含 SA-3；高危出口「立即转人工 / 拨打 120」 |
| ③ | 转人工 | `POST /api/handoff` → `PATCH /api/handoff/{id}` | ✅ 34ms | 草稿 `pending_confirm` + 用户可见提示；确认后 `queued`，未静默创建 |
| ④ | 复诊材料 | `GET /api/reports/visit-pack`（JSON + `format=html`） | ✅ 25ms | 只勾选 2 项指定字段；敏感字段未被默认勾选；HTML 含「非诊断结论」与「规则版本」页脚；无「显示全名」开关 |
| ⑤ | 流失预警 | `POST /api/chat`（两轮「不想戴了」） | ✅ 66ms | 首轮 `careSent=true`；次轮 `careSent=false`、`suppressed=true`，不二次劝说 |
| ⑥ | 配对 / 睡前准备 | `GET /api/setup/pairing` + `GET /api/readiness` | ✅ 15ms | 配对 3 步且设备已绑定；就绪 5 个检查点（3 组）；最近治疗夜 `2026-03-11` |

结论：导入的真实格式数据可以驱动晨间摘要、夜间极简应答、转人工、复诊材料、流失干预与睡前准备六条链路，
且对外口径（`建议处理`、夜间两出口、只读脱敏、不二次劝说）与 0.2.0 发布结论一致。

## 4. 问题清单与严重级别

级别定义：P0 阻断发布 ｜ P1 影响合规或结论正确性 ｜ P2 影响验证覆盖 ｜ P3 改进项/待确认。

| # | 级别 | 问题 | 影响 | 建议 |
| --- | --- | --- | --- | --- |
| 1 | P2 | 本环境无 Docker，镜像构建与 `docker compose up` 未实机执行 | Dockerfile/compose 只做了静态审查；容器网络、非 root 运行、健康检查指令未跑过 | 在有 Docker 的机器执行 `docker compose up -d --build` 复跑一次；`npm run smoke -- --base http://127.0.0.1:3000` 直接复用六流程断言 |
| 2 | P2 | 导入与报告链路都绑定 `SEED_DEVICE_SN`（单设备 MVP） | 多设备/多用户的真实数据无法经同一实例验证 | 阶段 5 起按用户维度参数化；本轮不扩大范围 |
| 3 | P2 | 样例字段命名（`alarm_codes` 用 `\|`、`position` 用 JSON 字符串）为本项目约定 | 设备厂商真实导出可能用逗号分隔或拆列 | 与数据/设备负责人确认导出规范后再定适配层，本轮先以文档固定契约 |
| 4 | P2 | `usage_minutes` 允许 5%（不少于 5 分钟）超过段时长的容差 | 过严会拒掉真实数据，过松会放过脏数据 | 容差为工程折中，需数据负责人确认是否改为「按设备型号配置」 |
| 5 | P3 | 健康检查只探 `telemetry_segments` 可读 | 无法发现「表存在但迁移未跑完」的极端半迁移状态 | 迁移在启动前同步执行，实际概率低；如需更严可加 `__drizzle_migrations` 计数校验 |
| 6 | P3 | 容器内迁移用 `scripts/migrate.mjs`，仓库侧用 `scripts/db-migrate.ts` | 双入口，存在不一致风险 | 两者共用同一 `drizzle/` 与 drizzle 官方 migrator，行为一致；后续可让 TS CLI 复用 mjs 逻辑 |
| 7 | P3 | 晨间报告样本晚数为 11（14 晚窗口中 C/D 级夜不参与统计） | 与 PRD「14 晚窗口」表述存在口径解释差 | 既有实现按质量门槛取样，本轮未改；建议产品在文案中明确「可用样本晚数」 |
| 8 | P3 | 干跑固定 `APP_NOW`，真实时间下若数据滞后，晨间报告会展示旧夜 | 演示时可能出现「今天没有新数据」 | staging 演示建议同时导入最新夜；产品侧需确认滞后阈值提示 |
| 9 | P3 | 样例数据由确定性模拟器生成（标注「示例数据，待审核」） | 不能替代真实患者数据验证 | 拿到首批真实导出后重导并复跑六流程，比对 DQ 分布与文案 |

无 P0 / P1 问题。所有对外口径在导入数据的链路上均保持 0.2.0 裁决结论。

## 5. 已知限制

- 未接真实 LLM：只验证确定性模板与降级路径；模型不可用由 `modelAvailable` 模拟。
- 未验证容器层：镜像构建、compose 依赖顺序、volume 持久化、`docker stop` 信号处理。
- 未做浏览器端 UI 截图回归：本轮为 HTTP 契约级冒烟；打印专项沿用 0.2.0 的 A4/2 页实测结论。
- 嵌入式 PG 的数据目录在干跑结束后删除（`.pg-staging/`），不保留跨次数据；需要留存时用 `--keep` 跑 `verify:pg`。
- 导入为「整夜替换」语义：同夜重导会刷新 `ingested_at`，历史逐次上报记录不保留（MVP 范围内可接受）。

## 6. 对场景、话术与降级的影响

- 规则与话术：零改动，六流程话术与 0.2.0 发布一致。
- 场景：AA-1（配对）、AA-3（夜间极简）、AA-4（晨报）、AA-5（流失）、复诊材料链路均以导入数据跑通。
- 降级：数据库不可用时 `/api/health` 返回 503，页面接口沿用既有 try/catch 降级，不新增兜底逻辑。
