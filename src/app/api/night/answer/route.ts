/**
 * PG-13 夜间应答接口（FR-MON-12，AA-3，AC-27）。
 *
 * 23:00–06:00 强制极简；白天可带 previewNight 按夜间口径预览。
 * 高危与越界在 AA-3 内部先短路，本接口不改判定语义。
 */

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { buildNightView } from '@/lib/scenarios/night-view'
import { defaultRegistry } from '@/lib/rules/thresholds'

const Body = z.object({
  text: z.string().min(1),
  sessionId: z.string().default('s-night'),
  /** ISO 时间；缺省用服务器当前时间判断是否处于夜间极简时段 */
  at: z.string().datetime().optional(),
  previewNight: z.boolean().optional(),
  consecutiveMisses: z.number().int().min(0).optional(),
  clarifyRounds: z.number().int().min(0).optional(),
})

export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json())
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues }, { status: 400 })
  }
  const b = parsed.data

  const view = buildNightView({
    text: b.text,
    at: b.at ? new Date(b.at) : new Date(),
    previewNight: b.previewNight,
    consecutiveMisses: b.consecutiveMisses,
    clarifyRounds: b.clarifyRounds,
    sessionId: b.sessionId,
  })

  return NextResponse.json({ view, ruleVersion: defaultRegistry.ruleVersion })
}
