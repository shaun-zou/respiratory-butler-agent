/**
 * PG-08 佩戴前卡点接口（FR-PREP-03/04/10/11，AA-2，AC-26）。
 *
 * GET  四类卡点的默认展示（漏气 / 憋闷 / 口干 / 面罩压迫）；
 * POST 按 topic 走一遍 AA-2 真实场景，返回 1 主行动 + 1 备选、声明与出口。
 */

import { NextResponse } from 'next/server'
import { z } from 'zod'
import {
  buildPrewearAnswer,
  isPrewearingTopic,
  prewearCatalog,
} from '@/lib/scenarios/prewear-view'
import { defaultRegistry } from '@/lib/rules/thresholds'

const Body = z.object({
  topic: z.string().min(1),
  sessionId: z.string().default('s-prewear'),
})

export async function GET() {
  return NextResponse.json({
    topics: prewearCatalog(),
    ruleVersion: defaultRegistry.ruleVersion,
  })
}

export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json())
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues }, { status: 400 })
  }
  const { topic, sessionId } = parsed.data
  if (!isPrewearingTopic(topic)) {
    return NextResponse.json({ error: '未知的卡点类型' }, { status: 400 })
  }

  return NextResponse.json({
    answer: buildPrewearAnswer(topic, { sessionId, ruleVersion: defaultRegistry.ruleVersion }),
    ruleVersion: defaultRegistry.ruleVersion,
  })
}
