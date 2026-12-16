# Windows Docker Desktop 本地运行 v0.2.1

面向 Windows 10/11 + Docker Desktop（WSL2 后端）的逐步说明，命令可直接复制到 **PowerShell** 执行。

> 版本号说明：应用内 `APP_VERSION` 为 **0.2.0**（见 Release Notes §7），`/api/health` 返回 `0.2.0` 是**预期值**；
> `v0.2.1` 是可部署打包版本（Postgres/Docker/遥测导入/健康检查）。

## 0. 三步跑起来（TL;DR）

```powershell
Copy-Item .env.example .env
docker compose up -d --build
curl.exe -s http://localhost:3000/api/health
```

浏览器打开 <http://localhost:3000>。首次构建约 3–8 分钟（取决于网络）。

## 1. 前置条件

| 项 | 要求 | 检查命令 |
| --- | --- | --- |
| Docker Desktop | 4.x，启用 WSL2 后端（Settings → General → Use WSL 2） | `docker version` |
| Compose | v2（`docker compose`，不是 `docker-compose`） | `docker compose version` |
| Git | 任意较新版本 | `git --version` |
| Node.js | 22 LTS（**仅**「宿主机导入遥测」需要；只跑容器可不装） | `node -v` |
| 端口 | 3000（应用）、5432（数据库，仅绑定 127.0.0.1） | `Test-NetConnection -ComputerName 127.0.0.1 -Port 3000` |

> 首次构建会拉取 `node:22-bookworm-slim`、`postgres:16-alpine`，请确保 Docker Desktop 已登录/可访问镜像仓库。

## 2. 获取代码并切到发布版本

```powershell
git clone https://github.com/shaun-zou/respiratory-butler-agent.git
cd respiratory-butler-agent
git fetch --all --tags
git checkout v0.2.1
```

首次构建请使用 Dockerfile 加固分支（见文末「修复说明」）：

```powershell
git checkout fix/docker-local   # 与 v0.2.1 同一份代码 + Dockerfile/gitattributes 加固
```

> ⚠️ **v0.2.1 标签的镜像有缺陷**：`scripts/migrate.mjs` 依赖的 `drizzle-orm` 未被 standalone 拷贝，
> 容器会在启动阶段报 `ERR_MODULE_NOT_FOUND` 并退出（已实测复现，修复见 `fix/docker-local`）。
> 本地跑请用 `fix/docker-local`；正式镜像等 `v0.2.2`（同一修复打 tag）。
> 两者应用代码与对外口径完全一致（`APP_VERSION` 仍是 0.2.0）。
>
> 另：若 `docker compose build` 在 `[builder 3/3]` 报 `npm error enoent spawn C:\Windows\System32\cmd.exe`，
> 说明你检出的 `fix/docker-local` 早于 2026-12-16 的二次修复（`.npmrc` 被 `COPY . .` 覆盖回 Windows 版）。
> 先 `git pull --ff-only origin fix/docker-local` 再构建。

## 3. 配置 .env

```powershell
Copy-Item .env.example .env
```

默认即可启动（`DB_AUTO_MIGRATE=1`、`DB_AUTO_SEED=0`）。首次演示若希望自动写入 30 夜示例数据：

```powershell
(Get-Content .env) -replace '^DB_AUTO_SEED=0', 'DB_AUTO_SEED=1' | Set-Content .env -Encoding ascii
```

可改的常用项（`.env`）：

```ini
APP_PORT=3000            # 宿主机端口；被占用时改成 3001
POSTGRES_PORT=5432       # 宿主机数据库端口；被占用时改成 5433
TZ=Asia/Shanghai         # 必填：夜间守卫按东八区 23:00–06:00 判定
DB_AUTO_SEED=1           # 空库写入 30 夜示例种子（示例数据，待审核）
# APP_NOW=2026-03-11T12:00:00   # 仅测试/演示固定「现在」，日常运行保持注释
```

> 种子的行为：`DB_AUTO_SEED=1` 只在 `telemetry_segments` 为空时写入，已有数据不会重复插入也不会被清空；
> 想让容器重新建表并回到空库才需要 `docker compose down -v`（**会删除数据卷里的全部数据**）。
> 正常开种子只需改 `.env` 后 `docker compose up -d`（compose 检测到环境变化会自动重建 app 容器）。

> `.env` 已被 `.gitignore` 忽略，不会被提交。容器内应用端口固定为 3000，改端口请改 `APP_PORT`（映射左侧）。

## 4. 启动

```powershell
docker compose up -d --build
docker compose ps
```

> 建议首次先单独构建，构建通过再起服务，避免把构建错误和启动错误混在一起看：
>
> ```powershell
> docker compose build app        # 期望最后出现 naming to ...-app 且无 ERROR
> docker compose up -d
> ```

预期输出（`docker compose ps`）：

```
NAME                      IMAGE                    STATUS                   PORTS
...-postgres-1            postgres:16-alpine       Up (healthy)             127.0.0.1:5432->5432/tcp
...-app-1                 ...-app                   Up (healthy)             0.0.0.0:3000->3000/tcp
```

启动顺序由编排保证：`postgres` 先 `pg_isready` 健康，随后 `app` 的 `scripts/start.sh` 会：

1. `wait-for-db.mjs` 重试连库（日志 `[start] 数据库就绪（第 N 次探测）`）；
2. `migrate.mjs` 执行 drizzle 迁移（日志 `[migrate] 迁移完成：public 下 15 张表`）；
3. `exec node server.js` 启动 standalone 服务；
4. 若 `DB_AUTO_SEED=1`，首次数据库访问时写入 30 夜种子（日志 `[db] 种子：已写入 30 夜`）。

查看日志：

```powershell
docker compose logs -f app          # 应用（Ctrl+C 退出跟踪，不会停容器）
docker compose logs -f postgres     # 数据库
docker compose logs --tail=100 app
```

## 5. 健康检查与打开页面

```powershell
curl.exe -s http://localhost:3000/api/health
```

预期：

```json
{
  "status": "ok",
  "version": "0.2.0",
  "ruleVersion": "v2",
  "db": { "driver": "postgres", "ok": true, "segments": 87 }
}
```

- `segments`：`DB_AUTO_SEED=1` 或导入样例后为 87（30 夜 + 1 段补觉）；未种子未导入时为 0，属正常。
- 返回 503 表示数据库不可用或迁移未生效，`db.error` 给出原因，先看 `docker compose logs app`。

页面入口（均为 200）：

| 页面 | 地址 |
| --- | --- |
| 首页 / PG-06 | <http://localhost:3000/> |
| 对话 | <http://localhost:3000/chat> |
| 夜间极简 | <http://localhost:3000/night> |
| 晨间报告 | <http://localhost:3000/reports/morning> |
| 指标 / 溯源 | <http://localhost:3000/reports/metric>、`/reports/trace` |
| 复诊材料 | <http://localhost:3000/reports/visit-pack> |
| 转人工坐席台 | <http://localhost:3000/handoff> |
| 配对 / 睡前准备 | <http://localhost:3000/setup>、`/readiness` |

## 6. 停止与重置

```powershell
docker compose stop            # 停容器，保留数据卷与镜像
docker compose down            # 删容器，保留数据卷（下次启动数据还在）
docker compose down -v         # 连 postgres 数据卷一起删（完全重置，下次重新建表）
docker image prune -f          # 可选：清理悬空镜像
```

修改代码后重建：

```powershell
docker compose up -d --build --force-recreate
```

## 7. 可选：导入真实格式遥测

### 方式 A（推荐，无需宿主机 Node/npm）：容器内一次性导入

`telemetry-import` 服务用构建阶段的 `builder` 镜像（含 TS 源码与 `tsx`）跑完即退出，
`./samples` 以只读卷挂入，不污染运行镜像：

```powershell
docker compose --profile tools run --rm telemetry-import
```

预期输出与下面宿主机方式一致（首次「新增 30 夜 / 写入 87 段」）。换文件或加参数时覆盖 command：

```powershell
docker compose --profile tools run --rm telemetry-import `
  ./node_modules/.bin/tsx scripts/import-telemetry.ts samples/telemetry/30-nights.csv
docker compose --profile tools run --rm telemetry-import `
  ./node_modules/.bin/tsx scripts/import-telemetry.ts samples/telemetry/30-nights.json --dry-run
```

导入后 `curl.exe -s http://localhost:3000/api/health` 应显示 `segments: 87`。

### 方式 B：宿主机执行（需要 Node 22 + `npm ci`）

`package-lock.json` 已补齐各平台可选依赖（含 `darwin-arm64`/`darwin-x64`/`win32-x64`），
`npm ci` 在 Windows 与 Linux 均可通过：

```powershell
npm ci
$env:DATABASE_URL = "postgresql://breath:breath_staging_pw@127.0.0.1:5432/breath"

npm run import:telemetry -- samples/telemetry/30-nights.json          # 首次：新增 30 夜 / 写入 87 段
npm run import:telemetry -- samples/telemetry/30-nights.json          # 再次：全部「跳过」，验证幂等
npm run import:telemetry -- samples/telemetry/30-nights.csv           # 跨格式同样全部跳过
```

预期报告尾部：

```
── 汇总 ──
新增 30 夜 / 替换 0 夜 / 跳过 0 夜；写入 87 段，未变 0 段
DQ 分布：{"A":26,"B":1,"C":1,"D":2}（判定沿用 rules/quality）
```

导入后刷新 <http://localhost:3000/reports/morning>，数据来自导入而非种子。

> 运行镜像本身不含 TS 源码与 `tsx`，所以 `docker compose exec app node scripts/import-telemetry.ts` 仍会失败；
> 导入请走上面的 A（builder 工具容器）或 B（宿主机）。

## 8. 常见错误

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| `Bind for 0.0.0.0:3000 failed: port is already allocated` | 宿主 3000 被占用 | `.env` 改 `APP_PORT=3001`，重启 `docker compose up -d` |
| `Bind for 127.0.0.1:5432 failed` | 本机已装 PostgreSQL | `.env` 改 `POSTGRES_PORT=5433`，导入命令的连接串同步改端口 |
| app 一直 `health: starting` / 日志 `等待数据库：ECONNREFUSED` | Postgres 未就绪或口令不一致 | `docker compose logs postgres`；核对 `.env` 的 `POSTGRES_PASSWORD` 与 `DATABASE_URL` |
| `/api/health` 503 + `relation "telemetry_segments" does not exist` | 迁移未执行 | 确认 `DB_AUTO_MIGRATE=1`；或 `docker compose exec app node scripts/migrate.mjs`（镜像已含该脚本） |
| 启动报 `bad interpreter: /bin/bash^M` | Windows 检出把脚本写成 CRLF | 用 v0.2.1 及以上（Dockerfile 已去 CR）；或在仓库 `git config core.autocrlf input` 后重新 clone/checkout |
| 构建报 `npm error enoent`（找不到 cmd.exe） | 仓库 `.npmrc` 的 `script-shell` 指向 Windows | v0.2.1 已传 `--script-shell=/bin/sh`；`fix/docker-local` 更彻底：`.npmrc` 不进构建上下文，deps 与 builder 各自生成 POSIX 版 |
| **构建在 `[builder 3/3]` 报 `npm error enoent spawn C:\Windows\System32\cmd.exe`** | 早期修复只在 deps 阶段重写 `.npmrc`，builder 的 `COPY . .` 又把仓库根 Windows 版覆盖回来（层与上下文语义） | 已修复（`fix/docker-local` 最新提交）：`.dockerignore` 排除 `.npmrc`，两个阶段各自 `printf` 生成；`git pull --ff-only origin fix/docker-local` 后 `docker compose build app` 重试 |
| `curl /api/health` 返回 HTML 404，源码里出现 `"b":"development"` | 3000 端口被本机旧的 `npm run dev` 进程占用，返回的不是容器 | 释放端口：`Get-NetTCPConnection -LocalPort 3000 -State Listen \| ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }`；或在 `.env` 设 `APP_PORT=3001` 用 <http://localhost:3001> |
| 构建极慢/卡在 npm | 网络或镜像源 | 配置 Docker Desktop 代理；`docker compose build --progress plain` 观察阶段 |
| 页面能开但无数据 | 未种子也未导入（`segments: 0`） | 设 `DB_AUTO_SEED=1` 后 `docker compose up -d`（空库自动写 30 夜），或按第 7 节导入样例 |
| **白天访问 `/`、`/reports/morning`、`/reports/visit-pack` 全部 307 到 `/chat?night=1`** | 容器时区是 UTC（如 04:58），被夜间守卫 23:00–06:00 误判为夜间 | `release/v0.2.2` 镜像已设 `ENV TZ=Asia/Shanghai`；旧镜像在 `.env` 加 `TZ=Asia/Shanghai` 后 `docker compose up -d` 重建。自查：`docker compose exec app node -e "console.log(new Date().toString())"` 应显示 `CST`/`+0800` |
| 白天/夜间判断仍不对 | 设置了 `APP_NOW` 锚点 | `.env` 中注释掉 `APP_NOW`，再 `docker compose up -d` |
| `docker compose` 报 `unknown command` | 用了 v1 或未启用 Compose v2 | 升级 Docker Desktop；确认 `docker compose version` 可用 |
| ARM64 Windows（骁龙等）构建提示平台不符 | 基础镜像默认跟随宿主架构 | 一般无需处理（两个基础镜像均多架构）；异常时 `docker compose build --platform linux/amd64` |

## 9. 本次检查结论与需你首跑验证的项

已静态检查（本环境无 Docker，无法实际构建镜像）：

- `.npmrc` 的 Windows `script-shell` 在 Linux 下**确实会**让 `npm run` 以 `enoent` 失败（已用最小工程复现）；
  `--script-shell=/bin/sh` 可覆盖，`fix/docker-local` 进一步把 `.npmrc` 排除出构建上下文，并在 deps 与 builder 两阶段各自生成 POSIX 版
  （只改 deps 阶段会被 builder 的 `COPY . .` 覆盖，已由实机构建日志 `#13 [builder 3/3] npm error enoent spawn C:\Windows\System32\cmd.exe` 证实并修复）。
- standalone 产物依赖齐全：`.next/standalone/node_modules` 含 `pg`（及 `pg-pool`/`pg-protocol` 等传递依赖）与 `@electric-sql/pglite`；但 **`drizzle-orm` 不会**被 standalone 自动拷贝（它被打进 server bundle，而 `scripts/migrate.mjs` 在运行时直接 import），
  已实测容器等价层报 `ERR_MODULE_NOT_FOUND`，并在 Dockerfile 中显式补拷 `node_modules/drizzle-orm`（无运行时依赖，单目录即可）。
- `drizzle/`、`scripts/*.mjs`、`.next/static` 均显式拷贝；仓库无 `public/` 目录，无需拷贝。
- `DB_AUTO_MIGRATE` 默认 1、`DB_AUTO_SEED` 默认 0；`/api/health` 200/503 语义、端口映射、`pgdata` 数据卷与 `pg_isready` 顺序均已核对。
- compose 暴露 `127.0.0.1:5432` 供宿主机导入；运行镜像无 `tsx`，导入走 `--profile tools` 的 builder 工具容器（第 7 节方式 A）。
- 容器等价层实测（standalone + drizzle-orm + scripts，真实 PostgreSQL 18.7）：`scripts/migrate.mjs` 迁移 15 张表 exit=0；
  经 `scripts/start.sh` 启动后 `/api/health` 返回 200（`db.driver=postgres`），`/`、`/reports/morning`、`/night` 均 200。

需你在 Windows Docker Desktop 首跑确认：

1. `docker compose up -d --build` 能成功产出镜像（首次拉取基础镜像与 npm 安装最耗时）；
2. `docker compose ps` 两个服务均为 `healthy`，`/api/health` 返回 200 且 `db.driver=postgres`；
3. 首页与 `/reports/morning` 正常渲染（有数据时晨报显示最新治疗夜）；
4. 宿主机导入命令能连通 `127.0.0.1:5432` 并输出「新增 30 夜」报告；
5. 若任一步失败，把 `docker compose logs app`、`docker compose logs postgres` 与失败命令贴回，便于定位。

## 10. 修复说明（分支 fix/docker-local）

| 修复 | 文件 | 原因 |
| --- | --- | --- |
| 从构建上下文排除 `.npmrc`，deps/builder 两阶段各自生成 `script-shell=/bin/sh` | `Dockerfile` + `.dockerignore` | 消除 Windows `script-shell` 导致的 `npm error enoent`；只改 deps 阶段会被 `COPY . .` 覆盖（已由实机构建日志证实） |
| 显式补拷 `node_modules/drizzle-orm` | `Dockerfile`（runner 阶段） | standalone 只打 bundle 不拷该包，`scripts/migrate.mjs` 运行时会 `ERR_MODULE_NOT_FOUND`（发布阻塞，已实测复现） |
| 构建/运行前去 CRLF 并补执行位 | `Dockerfile`（builder / runner） | Windows 检出 CRLF 会让 `./scripts/start.sh` 报 `bad interpreter` |
| 预建并授权 `.next/cache` | `Dockerfile`（runner） | 非 root 用户运行时 Next 需要可写缓存目录 |
| 统一换行策略 | `.gitattributes`（新增） | 保证 `*.sh` / `*.mjs` / `Dockerfile` / compose 始终 LF |
| 忽略本地数据目录 | `.dockerignore` | 避免把 `.pg-*` 干跑数据打进构建上下文 |

这些修改不改变应用行为与对外版本号（仍为 0.2.0）。

**是否需要 v0.2.2：需要。** 其中「补拷 `drizzle-orm`」属于发布阻塞：
`v0.2.1` 的镜像在容器内启动时必然失败（迁移脚本无法加载依赖），与数据卷是否为空无关。
建议在 Windows Docker Desktop 首跑通过后，将本分支并入 `main` 并打 `v0.2.2`；
`v0.2.1` 与 `v0.2.0` 的 tag 保持不动，Release notes 里注明「v0.2.1 镜像缺陷，请使用 v0.2.2」。
