/**
 * staging 干跑（阶段 4）：等价替代 docker compose 的本机验证路径。
 *
 * 无 Docker 环境下的等价编排：
 *   嵌入式 PostgreSQL（真实 Postgres 18）→ npm run db:migrate → 导入 30 夜样例（两次验证幂等）
 *   → bash scripts/start.sh（standalone server.js，生产运行形态）→ /api/health
 *   → 六条关键流程 HTTP 冒烟
 *
 * 用法：npm run staging:dry-run（需先 npm run build 产出 .next/standalone）
 * 结论与已知限制记录在 docs/validation-dry-run.md。
 */

import EmbeddedPostgres from 'embedded-postgres'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { existsSync, rmSync } from 'node:fs'
import { runSmokeFlows, type SmokeCheck } from './smoke-flows'

const PG_PORT = Number(process.env.DRY_RUN_PG_PORT ?? 55433)
const APP_PORT = Number(process.env.DRY_RUN_APP_PORT ?? 3127)
const DATA_DIR = process.env.DRY_RUN_PG_DIR ?? './.pg-staging'
const DB_NAME = 'breath_staging'
const DATABASE_URL = `postgresql://breath:breath@127.0.0.1:${PG_PORT}/${DB_NAME}`
const BASE = `http://127.0.0.1:${APP_PORT}`
const APP_NOW = process.env.APP_NOW ?? '2026-03-11T12:00:00'
const SAMPLE = 'samples/telemetry/30-nights.json'

const env: NodeJS.ProcessEnv = {
  ...process.env,
  DATABASE_URL,
  DB_AUTO_MIGRATE: '1',
  DB_AUTO_SEED: '0',
  APP_NOW,
  PORT: String(APP_PORT),
  HOSTNAME: '127.0.0.1',
  NODE_ENV: 'production',
}

interface Step {
  name: string
  ok: boolean
  detail: string
}

const steps: Step[] = []

function record(name: string, ok: boolean, detail: string): void {
  steps.push({ name, ok, detail })
  console.log(`${ok ? '✅' : '❌'} ${name}：${detail}`)
}

function tsx(args: string[]): { status: number | null; out: string } {
  const r = spawnSync('./node_modules/.bin/tsx', args, { env, encoding: 'utf8' })
  return { status: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` }
}

async function waitHealth(timeoutMs = 120_000): Promise<{ status: number; body: any }> {
  const deadline = Date.now() + timeoutMs
  let last = '服务未响应'
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE}/api/health`)
      const body = await res.json()
      if (res.ok) return { status: res.status, body }
      last = `状态码 ${res.status}：${JSON.stringify(body.db ?? body)}`
    } catch (e) {
      last = e instanceof Error ? e.message : String(e)
    }
    await new Promise((r) => setTimeout(r, 1000))
  }
  throw new Error(`/api/health 在 ${timeoutMs}ms 内未就绪：${last}`)
}

async function main(): Promise<void> {
  if (!existsSync('.next/standalone/server.js')) {
    console.error('[dry-run] 缺少 .next/standalone/server.js，请先执行：npm run build')
    process.exitCode = 1
    return
  }

  console.log(`[dry-run] 嵌入式 PostgreSQL 端口 ${PG_PORT}，应用端口 ${APP_PORT}，APP_NOW=${APP_NOW}`)
  rmSync(DATA_DIR, { recursive: true, force: true })
  const pg = new EmbeddedPostgres({
    databaseDir: DATA_DIR,
    user: 'breath',
    password: 'breath',
    port: PG_PORT,
    persistent: true,
    // 注：autoRehydrateSymlinks 仅 embedded-postgres 18.7 提供，本项目固定 18.4.0-beta.17，故不传。
    onLog: () => {},
    onError: (e) => console.error(`  [pg:err] ${e instanceof Error ? e.message : String(e)}`),
  })

  let server: ChildProcess | null = null
  let serverLog = ''
  let smoke: SmokeCheck[] = []

  try {
    await pg.initialise()
    await pg.start()
    await pg.createDatabase(DB_NAME)
    record('准备：真实 Postgres 实例', true, `PostgreSQL @ ${PG_PORT}，库 ${DB_NAME}`)

    const migrate = tsx(['scripts/db-migrate.ts'])
    record(
      '迁移：npm run db:migrate',
      migrate.status === 0,
      migrate.status === 0 ? '迁移完成（15 张表）' : migrate.out.slice(-400),
    )

    const first = tsx(['scripts/import-telemetry.ts', SAMPLE])
    const firstSummary = /新增 (\d+) 夜 \/ 替换 (\d+) 夜 \/ 跳过 (\d+) 夜；写入 (\d+) 段/.exec(first.out)
    record(
      '导入：首次导入 30 夜样例',
      first.status === 0 && firstSummary?.[1] === '30',
      firstSummary ? firstSummary[0] : first.out.slice(-400),
    )

    const second = tsx(['scripts/import-telemetry.ts', SAMPLE])
    const secondSummary = /新增 (\d+) 夜 \/ 替换 (\d+) 夜 \/ 跳过 (\d+) 夜；写入 (\d+) 段/.exec(second.out)
    record(
      '导入：同夜重复导入幂等',
      second.status === 0 && secondSummary?.[3] === '30',
      secondSummary ? secondSummary[0] : second.out.slice(-400),
    )

    server = spawn('bash', ['scripts/start.sh'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
    server.stdout?.on('data', (d: Buffer) => {
      serverLog += d.toString()
    })
    server.stderr?.on('data', (d: Buffer) => {
      serverLog += d.toString()
    })

    const health = await waitHealth()
    record(
      '健康检查：GET /api/health',
      health.status === 200 && health.body.db?.driver === 'postgres',
      `driver=${health.body.db?.driver}，segments=${health.body.db?.segments}，ruleVersion=${health.body.ruleVersion}`,
    )

    smoke = await runSmokeFlows(BASE)
  } catch (e) {
    record('干跑中断', false, e instanceof Error ? e.message : String(e))
  } finally {
    if (server) {
      server.kill('SIGTERM')
      await new Promise((r) => setTimeout(r, 1500))
      if (!server.killed) server.kill('SIGKILL')
    }
    await pg.stop().catch(() => {})
    rmSync(DATA_DIR, { recursive: true, force: true })
  }

  console.log('\n── 六条关键流程 ──')
  for (const c of smoke) console.log(`${c.passed ? '✅' : '❌'} ${c.name}（${c.ms}ms）：${c.detail}`)

  const smokePassed = smoke.filter((c) => c.passed).length
  const stepsPassed = steps.filter((s) => s.ok).length
  console.log(`\n干跑：编排步骤 ${stepsPassed}/${steps.length}；六流程 ${smokePassed}/${smoke.length}`)
  if (stepsPassed !== steps.length || smoke.length === 0 || smokePassed !== smoke.length) {
    if (serverLog) console.error(`\n[app 日志尾部]\n${serverLog.slice(-1500)}`)
    process.exitCode = 1
  }
}

main().catch((e: unknown) => {
  console.error(`[dry-run] 失败：${e instanceof Error ? e.message : String(e)}`)
  process.exitCode = 1
})
