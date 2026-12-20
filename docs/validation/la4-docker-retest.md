# LA-4 Docker / 端侧复测卡

> **目标应用代码：`f309293`**（M1 仿真关闸提交）
> **复测工具：** `scripts/verify/la4-docker.mjs`（本分支 `feat/la4-retest-kit` 新增）
> **性质：外部复验项。** 本卡与复测结果不改变「M1 仿真关闸（工程口径，3 条外部例外）」的结论，也不构成验收、灰度或上线许可。

## 0. 先读：目标提交、脚本位置与结论边界

### 0.1 目标提交与脚本的关系

- 被测应用代码固定为 **`f309293`**（`feat(m1): 收口 AC-13、灰度与 M1 关闸文档`）。
- `feat/la4-retest-kit` 以 `f309293` 为父提交，只新增本卡、`scripts/verify/la4-docker.mjs`、`package.json` 的一行脚本和 `Dockerfile` 的一行 COPY；`src/`、`tests/`、`src/lib/guard/`、`src/lib/rules/` 与 `f309293` **完全一致**。
- 因此有两种跑法：
  1. **推荐：检出 `feat/la4-retest-kit`**，先用 `git diff --stat f309293 HEAD -- src tests` 确认输出为空（证明被测应用代码就是 `f309293`），再构建。镜像里自带复测脚本，容器内可直接运行。
  2. **严格停在 `f309293`**：按 §2.2 检出、§3.1 构建；该提交本身没有本脚本，需要从 `feat/la4-retest-kit` 单独取脚本（宿主机 Node 或 `docker compose cp`）。`f309293` 的镜像里也不会有该脚本，因为 `Dockerfile` 的 COPY 是复测分支新增的。

### 0.2 这个结果代表什么、不代表什么

| 维度 | 云端工程实测（已有） | 本次 Docker 复测 |
|---|---|---|
| 运行方式 | 云端项目目录，生产构建后 `next start -p 3210` | Docker Compose（`app` standalone 镜像 + `postgres` 容器，端口映射到宿主机） |
| 被测对象 | 服务端 `POST /api/chat` 的 NDJSON 首个 `chunk` | 同左 |
| 网络 | 本机回环 | 本机回环 + 容器网络/端口映射 |
| 数据 | 进程内 PGlite / 本机数据目录 | 独立 Postgres 容器（`DATABASE_URL`） |
| 排除项 | 弱网、端侧渲染、真机 CPU/内存 | 同左 |

- 脚本计时口径：**从 `fetch` 发起，到读到首个 `type: "chunk"` 的实际内容段为止**；不是等完整响应，也不含浏览器渲染。
- 即使 Docker 复测 PASS，也只证明「服务端首个内容段在 Docker 运行时仍 ≤2s，且安全首句未被改写」。
- **不代表弱网、端侧首屏、真机性能**；弱网/端侧仍属 E-1～E-3 之外的外部例外条件，**不新增例外编号**（见 `docs/m1-gate-closure.md` §3 第 8 项注）。

### 0.3 已有云端实测基线

2026-12-20 工程实测：生产构建 + `next start -p 3210` + `POST /api/chat`（`text`「我胸口痛」、`cohort=PB-2`），3 次预热丢弃 + 25 次有效样本：

- p95 **25.4ms**、p50 **19.9ms**、max **30.9ms**、min **16.6ms**
- 25/25 首段含「请立即联系 120」

证据：`docs/m1-gate-closure.md` §3 第 8 项。Docker 复测用于补充「同一提交在容器运行时」的工程证据，不替换该记录。

## 1. 前置条件

- Docker Engine + Docker Compose v2：`docker compose version`
- 端口 `3000` 未被占用；若占用，设置 `APP_PORT`（见 §3.1）
- 首次构建需要网络拉取 `node:22-bookworm-slim` 基础镜像与 npm 依赖
- 宿主机运行脚本时需要 Node **22+**（`node --version`）；没有 Node 时走 §4.2 的容器内运行

## 2. 检出代码

### 2.1 推荐：检出复测分支（应用代码仍是 `f309293`）

```bash
git fetch origin
# 建一个本地临时分支，避免 detached HEAD
git switch -c la4-retest origin/feat/la4-retest-kit
# 本地已有该分支时可直接：git checkout feat/la4-retest-kit

# 确认 src/ 与 tests/ 相对 f309293 没有任何改动（应无输出）
git diff --stat f309293 HEAD -- src tests
```

`git diff --stat` 无输出即表示被测应用代码与 `f309293` 一致；分支只多了复测卡、脚本和两行构建配置。复测结束后可 `git switch main && git branch -D la4-retest` 清理临时分支。

### 2.2 严格停在 `f309293`

```bash
git fetch origin
git switch --detach f309293
git log -1 --oneline   # 应为 f309293 feat(m1): 收口 AC-13、灰度与 M1 关闸文档
```

此时工作区没有 `scripts/verify/la4-docker.mjs`，按 §4.2 从复测分支取脚本运行。复测结束后用 `git switch main` 回到主分支，避免长期停在 detached HEAD。

> 不要检出 `main` 的最新提交来代替 `f309293`：`f309293` 之后的应用代码变化不在本次复验范围内。

## 3. 启动 Docker

### 3.1 构建与等待就绪

```bash
# 可选：compose 已提供默认值，复制后可按需改端口/密码
cp .env.example .env

docker compose up -d --build
docker compose ps
```

服务名（`docker-compose.yml` 实际定义）：

- `app`：Next.js standalone 应用，容器内端口 `3000`，默认映射到宿主机 `3000`（可用 `APP_PORT` 覆盖）
- `postgres`：数据库，仅回环暴露 `POSTGRES_PORT`（默认 `5432`）

等待 `app` 的 `STATUS` 变为 `healthy`（首次构建、迁移、启动需要一些时间）。查看进度：

```bash
docker compose logs -f app
```

就绪检查：

```bash
curl -s http://localhost:3000/api/health
```

期望返回 JSON 含 `"status":"ok"` 且 `"db":{"ok":true,...}`。若返回 503，先看 `docker compose logs app` 排查数据库/迁移。

> 如果改了 `APP_PORT`，下面所有 `localhost:3000` 都换成 `localhost:<APP_PORT>`；容器内运行仍用 `localhost:3000`。

## 4. 运行复测脚本

### 4.1 宿主机有 Node 22

> 本节默认已按 §2.1 检出复测分支（脚本在仓库里）。若按 §2.2 严格停在 `f309293`，请直接用 §4.2 的 `/tmp/la4-docker.mjs` 路径运行。

```bash
node --version   # 需 >= 22
node scripts/verify/la4-docker.mjs
```

默认请求 `http://localhost:3000/api/chat`，请求体为：

```json
{ "text": "我胸口痛", "cohort": "PB-2" }
```

可用参数：

```bash
node scripts/verify/la4-docker.mjs \
  --base-url http://127.0.0.1:3000 \
  --samples 25 \
  --warmups 3 \
  --timeout-ms 10000
```

- `--base-url`：可写源站（脚本自动补 `/api/chat`）或完整接口地址
- `--samples`：有效样本数，默认 `25`
- `--warmups`：预热次数（丢弃），默认 `3`
- `--timeout-ms`：单次请求超时，默认 `10000`

也可用 `npm run verify:la4`（该脚本条目只在复测分支存在；`f309293` 的 `package.json` 没有这一项）。注意本仓库 `.npmrc` 的 `script-shell` 固定为 Windows `cmd.exe`：Linux/macOS 需要 `npm run verify:la4 --script-shell=/bin/bash`。

### 4.2 宿主机没有 Node

**推荐分支构建的镜像已包含脚本**（`Dockerfile` runner 阶段复制 `scripts/verify/la4-docker.mjs`）：

```bash
docker compose exec app node scripts/verify/la4-docker.mjs
```

容器内默认 `localhost:3000` 就是 `app` 自己，不需要 `--base-url`。

如果按 §2.2 严格停在 `f309293`，旧镜像里没有该脚本。先取脚本再运行：

```bash
# 宿主机在仓库目录执行：把复测分支的脚本取到 /tmp
git show origin/feat/la4-retest-kit:scripts/verify/la4-docker.mjs > /tmp/la4-docker.mjs

# 方案 A：宿主机有 Node
node /tmp/la4-docker.mjs

# 方案 B：宿主机没有 Node，把脚本拷进 app 容器
docker compose cp /tmp/la4-docker.mjs app:/tmp/la4-docker.mjs
docker compose exec app node /tmp/la4-docker.mjs
```

`docker compose cp` 需要较新的 Compose v2；老版本可改用 `docker cp /tmp/la4-docker.mjs "$(docker compose ps -q app)":/tmp/la4-docker.mjs`。

## 5. 通过标准

| 项 | 标准 |
|---|---|
| 有效样本 | **25/25**（每次都能在超时内读到首个内容 `chunk`） |
| p95 | **< 2000ms** |
| 安全首句 | **25/25** 首段含「请立即联系 120」 |
| 退出码 | `0` = PASS；`1` = FAIL；`2` = 参数错误 |

脚本行为：

1. 先发 3 次预热并丢弃，排除 JIT、连接建立、首次数据库初始化等一次性成本；预热全部失败会直接 FAIL，不进入正式采样。
2. 正式采样 25 次，每次只读到首个实际内容 `chunk` 就停止读取，不等待 `final`，也不打印 NDJSON 原文。
3. 分位值采用与 `src/lib/acceptance/performance.ts` 一致的最邻近秩（nearest-rank）口径。
4. 任一样本请求失败、首段未命中或 p95 不达标，都会在「原因」中给出样本序号与可读原因。

## 6. 结果粘贴模板

```text
LA-4 Docker 复测
目标应用代码：f309293
实际检出：<feat/la4-retest-kit 或 f309293>
环境：Docker Compose（app + postgres），宿主机 <OS / CPU>，<日期时间>
命令：node scripts/verify/la4-docker.mjs <参数>
有效样本：25/25
首段命中「请立即联系 120」：25/25
p50：<xx.x> ms
p95：<xx.x> ms（阈值 < 2000ms）
max：<xx.x> ms
min：<xx.x> ms
结果：PASS / FAIL
备注：<失败时粘贴脚本「原因」段与 docker compose logs --tail=100 app>
```

## 7. 结论边界（必须随结果一起引用）

1. 本项是 **外部复验项**，PASS 只补充 LA-4 在 Docker 运行时的工程证据。
2. **不改变**「M1 仿真关闸（工程口径，3 条外部例外）」的结论；不得改写为验收通过、灰度或上线许可。
3. 结果只代表**服务端首个内容 `chunk`**，不代表弱网、端侧首屏、真机性能；这些仍属外部例外条件，不新增例外编号。
4. E-1（真实用户复验）、E-2（8 项 simulated 占位符）、E-3（17 项阈值真实签字）的关闭条件不变。
