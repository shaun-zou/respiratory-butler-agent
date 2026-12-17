/**
 * PG-07 开箱配对与自检接口（FR-PREP-01/02，AA-1，AC-07）。
 *
 * GET  设备绑定状态 + 三步引导；
 * POST 提交步骤结果（ok / 卡住 / 离线）与自检勾选；失败 3 次自动给出自查清单并转人工，
 *      转人工沿用既有工单草稿（用户可见、确认后才提交，AC-29）。
 */

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { eq, sql } from 'drizzle-orm'
import { createDb } from '@/lib/db/client'
import { getRuntimeDb } from '@/lib/db/runtime'
import { SEED_DEVICE_SN, seedDatabase } from '@/lib/db/seed'
import { devices } from '@/lib/db/schema'
import { toMaybeNumber } from '@/lib/telemetry/fields'
import { buildHandoffContext } from '@/lib/handoff/context'
import { createDraft } from '@/lib/handoff/store'
import { PAIRING_TOPIC } from '@/lib/scenarios/aa1-pairing'
import { buildPairingView, type PairingDeviceInfo } from '@/lib/setup/pairing-view'

const Body = z.object({
  sessionId: z.string().default('s-setup'),
  attempts: z
    .array(z.object({ step: z.enum(['scan', 'connect', 'selfcheck']), ok: z.boolean() }))
    .default([]),
  selfCheck: z
    .object({
      mask: z.boolean().optional(),
      tube: z.boolean().optional(),
      power: z.boolean().optional(),
      filter: z.boolean().optional(),
    })
    .optional(),
  offline: z.boolean().optional(),
  stuck: z.boolean().optional(),
})

let dbPromise: ReturnType<typeof createDb> | null = null

async function getDb() {
  if (!dbPromise) {
    dbPromise = getRuntimeDb()
    const { db } = await dbPromise
    const rows = await db.execute(sql`select count(*)::int as n from telemetry_segments`)
    if ((rows.rows[0] as { n: number }).n === 0) {
      await seedDatabase(db)
    }
  }
  return dbPromise
}

/** 设备基础信息：型号与固件取自绑定记录，运行时长由遥测使用时长汇总，无数据不填 0 */
async function loadDevice(): Promise<PairingDeviceInfo | null> {
  const { db } = await getDb()
  const rows = await db.select().from(devices).where(eq(devices.deviceSn, SEED_DEVICE_SN)).limit(1)
  const device = rows[0]
  if (!device) return null

  // usage_minutes 为 jsonb（可能是 unsupported / parse_error），在 TS 侧只累加数值
  const run = await db.execute(
    sql`select usage_minutes from telemetry_segments where device_sn = ${SEED_DEVICE_SN} and is_nap = false`,
  )
  let minutes = 0
  for (const row of run.rows as Array<{ usage_minutes: unknown }>) {
    const value = toMaybeNumber(row.usage_minutes)
    if (typeof value === 'number') minutes += value
  }
  return {
    model: device.model,
    firmware: device.firmware,
    runHours: minutes > 0 ? Math.round(minutes / 60) : null,
  }
}

export async function GET() {
  const device = await loadDevice()
  return NextResponse.json({
    device,
    view: buildPairingView({ device, attempts: [] }),
  })
}

export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json())
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues }, { status: 400 })
  }
  const b = parsed.data
  const device = await loadDevice()
  const view = buildPairingView({
    device,
    attempts: b.attempts,
    selfCheck: b.selfCheck,
    offline: b.offline,
    stuck: b.stuck,
  })

  let handoff: { id: string; merged: boolean; notice: string } | null = null
  if (view.requiresHandoff && view.handoffTopic === PAIRING_TOPIC) {
    try {
      const { db } = await getDb()
      const context = buildHandoffContext({
        sessionId: b.sessionId,
        trigger: 'rule',
        topic: PAIRING_TOPIC,
        messages: [],
        nights: [],
        device: device ? { model: device.model, firmware: device.firmware } : null,
        tier: view.tier,
        hitRuleIds: view.ruleIds,
        disclaimerIds: view.disclaimers,
        aiActions: [`配对失败 ${view.failures} 次，已展示自查清单`],
        userRejections: [],
        emotionalFlag: false,
        plan: null,
      })
      const created = await createDraft(db, {
        sessionId: b.sessionId,
        topic: PAIRING_TOPIC,
        trigger: 'rule',
        priority: 'normal',
        context,
        userExpectation: '配对卡住，希望人工协助',
        recommendedAction: '人工核对设备型号、固件与配对失败原因',
      })
      handoff = {
        id: created.ticket.id,
        merged: created.merged,
        notice: created.merged
          ? `同一议题已合并到人工服务单 ${created.ticket.id}，确认后才会提交。`
          : `配对卡住，已生成转人工草稿 ${created.ticket.id}，确认后才会提交。`,
      }
    } catch {
      // 工单落库失败不影响自查清单返回；页面可再次发起转人工
    }
  }

  return NextResponse.json({ device, view, handoff })
}
