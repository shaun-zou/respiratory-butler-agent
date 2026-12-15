/**
 * 健康检查（部署包 / staging 干跑）。
 *
 * GET /api/health
 * - 200：进程与数据库均可用（迁移已生效，能读 telemetry_segments）
 * - 503：数据库不可用或迁移缺失；body 里给出驱动与错误原因
 *
 * 只做只读探测，不触发种子，避免健康检查把空库写满示例数据。
 */

import { NextResponse } from 'next/server'
import { sql } from 'drizzle-orm'
import { resolveDatabaseTarget } from '@/lib/db/client'
import { getRuntimeDb } from '@/lib/db/runtime'
import { defaultRegistry } from '@/lib/rules/thresholds'
import { APP_VERSION } from '@/lib/version'

export const dynamic = 'force-dynamic'
export const revalidate = 0

export async function GET() {
  const started = Date.now()
  let driver: string = 'unknown'
  try {
    driver = resolveDatabaseTarget().driver
    const { db } = await getRuntimeDb()
    const rows = await db.execute(sql`select count(*)::int as n from telemetry_segments`)
    const segments = Number((rows.rows[0] as { n: number } | undefined)?.n ?? 0)
    return NextResponse.json({
      status: 'ok',
      version: APP_VERSION,
      ruleVersion: defaultRegistry.ruleVersion,
      time: new Date().toISOString(),
      uptimeSeconds: Math.round(process.uptime()),
      db: { driver, ok: true, latencyMs: Date.now() - started, segments },
    })
  } catch (e) {
    return NextResponse.json(
      {
        status: 'error',
        version: APP_VERSION,
        ruleVersion: defaultRegistry.ruleVersion,
        time: new Date().toISOString(),
        uptimeSeconds: Math.round(process.uptime()),
        db: {
          driver,
          ok: false,
          latencyMs: Date.now() - started,
          error: e instanceof Error ? e.message : String(e),
        },
      },
      { status: 503 },
    )
  }
}
