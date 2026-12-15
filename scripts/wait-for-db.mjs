/**
 * 等待 Postgres 可连接（容器编排的就绪探测）。
 *
 * 未设置 DATABASE_URL 时直接返回：本机默认走 PGlite，不需要等待。
 * 超时以非 0 退出，交给编排层重启（compose restart: unless-stopped 会重试）。
 */

import { Pool } from 'pg'

const url = process.env.DATABASE_URL
if (!url) {
  console.log('[start] 未设置 DATABASE_URL，使用 PGlite（本地默认）')
  process.exit(0)
}

const timeoutMs = Number(process.env.DB_WAIT_TIMEOUT_MS ?? 60000)
const deadline = Date.now() + timeoutMs
const pool = new Pool({ connectionString: url, max: 1, connectionTimeoutMillis: 3000 })

let attempt = 0
let lastError = ''
while (Date.now() < deadline) {
  attempt += 1
  try {
    await pool.query('select 1')
    console.log(`[start] 数据库就绪（第 ${attempt} 次探测）`)
    await pool.end()
    process.exit(0)
  } catch (e) {
    lastError = e instanceof Error ? e.message : String(e)
    await new Promise((r) => setTimeout(r, 1000))
  }
}

await pool.end().catch(() => {})
console.error(`[start] ${timeoutMs}ms 内未连上数据库：${lastError}`)
process.exit(1)
