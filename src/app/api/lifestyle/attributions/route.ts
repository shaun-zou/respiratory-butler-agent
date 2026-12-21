/**
 * 生活方式归因接口（BE-07；FR-LIFE-13/14；AC-19）。
 *
 * GET  /api/lifestyle/attributions  读取归因（固定 notCausal=true，缺失字段 null）
 * POST /api/lifestyle/attributions  写入三段对照 / 阶段复盘，`not_causal` 固定 true
 *
 * 归因只写「观察到 / 未观察到变化」，不写因果定论，不做跨用户比较；
 * 样本晚数缺失写 null、不写 0；样本 <3 晚只展示趋势。
 * 初始化统一走 `getSeededRuntimeDb()`；无新增表/列。
 */

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getSeededRuntimeDb } from '@/lib/db/runtime'
import { SEED_USER_ID } from '@/lib/db/seed'
import {
  LIFESTYLE_ATTRIBUTION_CONCLUSIONS,
  LIFESTYLE_FACTOR_CODES,
  LIFESTYLE_NEXT_ACTIONS,
  type LifestyleAttributionConclusion,
  type LifestyleFactorCode,
  type LifestyleNextAction,
} from '@/lib/db/schema'
import {
  readLifestyleAttributions,
  saveLifestyleAttributionView,
} from '@/lib/lifestyle/attribution-service'
import { LIFESTYLE_GENERAL_NOTE, NO_CAUSAL_LABEL } from '@/lib/lifestyle/copy'
import { lifestyleErrorResponse } from '@/app/api/lifestyle/shared'

const FACTOR_VALUES = LIFESTYLE_FACTOR_CODES as unknown as [LifestyleFactorCode, ...LifestyleFactorCode[]]
const CONCLUSION_VALUES = LIFESTYLE_ATTRIBUTION_CONCLUSIONS as unknown as [
  LifestyleAttributionConclusion,
  ...LifestyleAttributionConclusion[],
]
const NEXT_ACTION_VALUES = LIFESTYLE_NEXT_ACTIONS as unknown as [LifestyleNextAction, ...LifestyleNextAction[]]

const Query = z.object({
  userId: z.string().min(1).max(120).optional(),
  factor: z.enum(FACTOR_VALUES).optional(),
})

const JsonObject = z.record(z.unknown())

const Body = z.object({
  userId: z.string().min(1).max(120).optional(),
  planId: z.number().int().positive().nullish(),
  weekStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  factor: z.enum(FACTOR_VALUES),
  periodStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  periodEnd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  execution: JsonObject.nullish(),
  intermediateMetrics: JsonObject.nullish(),
  resultMetrics: JsonObject.nullish(),
  sampleNights: z.number().int().positive().nullish(),
  executionWeeks: z.number().int().positive().nullish(),
  comparable: z.boolean().nullish(),
  confounders: z.array(z.string().min(1).max(80)).nullish(),
  conclusion: z.enum(CONCLUSION_VALUES).nullish(),
  conclusionNote: z.string().max(480).nullish(),
  nextAction: z.enum(NEXT_ACTION_VALUES).nullish(),
  review: JsonObject.nullish(),
  computeExecutionFromCheckins: z.boolean().optional(),
})

export async function GET(req: Request) {
  const url = new URL(req.url)
  const parsed = Query.safeParse(Object.fromEntries(url.searchParams))
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues }, { status: 400 })
  }
  const q = parsed.data
  const userId = q.userId ?? SEED_USER_ID

  try {
    const { db } = await getSeededRuntimeDb()
    const attributions = await readLifestyleAttributions(db, {
      userId,
      factor: q.factor ?? null,
    })
    return NextResponse.json({
      userId,
      attributions,
      notCausalLabel: NO_CAUSAL_LABEL,
      isPlaceholder: true,
      note: `${LIFESTYLE_GENERAL_NOTE} 归因只写观察到/未观察到变化，不构成因果结论。`,
    })
  } catch (error) {
    return lifestyleErrorResponse(error)
  }
}

export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues }, { status: 400 })
  }
  const body = parsed.data
  const userId = body.userId ?? SEED_USER_ID

  try {
    const { db } = await getSeededRuntimeDb()
    const result = await saveLifestyleAttributionView(db, {
      userId,
      planId: body.planId,
      weekStart: body.weekStart,
      factor: body.factor,
      periodStart: body.periodStart,
      periodEnd: body.periodEnd,
      execution: body.execution,
      intermediateMetrics: body.intermediateMetrics,
      resultMetrics: body.resultMetrics,
      sampleNights: body.sampleNights,
      executionWeeks: body.executionWeeks,
      comparable: body.comparable,
      confounders: body.confounders,
      conclusion: body.conclusion,
      conclusionNote: body.conclusionNote,
      nextAction: body.nextAction,
      review: body.review,
      computeExecutionFromCheckins: body.computeExecutionFromCheckins,
    })
    return NextResponse.json({
      userId,
      ...result,
      notCausalLabel: NO_CAUSAL_LABEL,
      isPlaceholder: true,
    })
  } catch (error) {
    return lifestyleErrorResponse(error)
  }
}
