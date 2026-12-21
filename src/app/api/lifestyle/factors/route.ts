/**
 * 生活方式因素选择接口（BE-07；FR-LIFE-01、FR-LIFE-07~11；AC-19）。
 *
 * GET  /api/lifestyle/factors  当前主攻/观察项 + 六类因素目录（含 3 级微任务库）
 * POST /api/lifestyle/factors  写入因素评估并确定性选择主攻因素，幂等落库
 *
 * 口径：
 * - 主攻最多 1 个、观察最多 2 个；有效晚数不足 3 晚不下主攻结论；
 * - 医嘱指定重点优先；多候选但无已确认 `rank` 时不自行计算排序权重（DATA-03 A-9 / D-10）；
 * - 缺失一律 null，不写 0；不做诊断、不做跨用户比较。
 *
 * 初始化统一走 `getSeededRuntimeDb()`；无新增表/列，因此无迁移。
 */

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getSeededRuntimeDb } from '@/lib/db/runtime'
import { SEED_USER_ID } from '@/lib/db/seed'
import {
  LIFESTYLE_FACTOR_CODES,
  LIFESTYLE_FACTOR_SIGNALS,
  LIFESTYLE_FACTOR_SOURCES,
  type LifestyleFactorCode,
  type LifestyleFactorSignal,
  type LifestyleFactorSource,
} from '@/lib/db/schema'
import { loadFactorSelection, selectLifestyleFactors } from '@/lib/lifestyle/factor-service'
import { factorCatalog } from '@/lib/lifestyle/library'
import { LIFESTYLE_GENERAL_NOTE } from '@/lib/lifestyle/copy'
import { lifestyleErrorResponse } from '@/app/api/lifestyle/shared'

const FACTOR_VALUES = LIFESTYLE_FACTOR_CODES as unknown as [LifestyleFactorCode, ...LifestyleFactorCode[]]
const SIGNAL_VALUES = LIFESTYLE_FACTOR_SIGNALS as unknown as [LifestyleFactorSignal, ...LifestyleFactorSignal[]]
const SOURCE_VALUES = LIFESTYLE_FACTOR_SOURCES as unknown as [LifestyleFactorSource, ...LifestyleFactorSource[]]

const Query = z.object({
  userId: z.string().min(1).max(120).optional(),
})

const FactorItem = z.object({
  factor: z.enum(FACTOR_VALUES),
  signal: z.enum(SIGNAL_VALUES).nullish(),
  /** 有效晚数；缺失 null，不写 0 */
  evidenceNights: z.number().int().positive().nullish(),
  actionable: z.boolean().nullish(),
  /** 已确认排序位次；本服务不计算权重 */
  rank: z.number().int().positive().nullish(),
  selectionReason: z.string().max(240).nullish(),
  source: z.enum(SOURCE_VALUES).nullish(),
  doctorPriority: z.boolean().optional(),
  excluded: z.boolean().optional(),
  excludedUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
  excludedReason: z.string().max(240).nullish(),
})

const Body = z.object({
  userId: z.string().min(1).max(120).optional(),
  factors: z.array(FactorItem).min(1).max(6),
})

export async function GET(req: Request) {
  const url = new URL(req.url)
  const parsed = Query.safeParse(Object.fromEntries(url.searchParams))
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues }, { status: 400 })
  }
  const userId = parsed.data.userId ?? SEED_USER_ID
  const { db } = await getSeededRuntimeDb()
  const selection = await loadFactorSelection(db, userId)

  return NextResponse.json({
    userId,
    selection,
    catalog: factorCatalog(),
    isPlaceholder: true,
    note: `${LIFESTYLE_GENERAL_NOTE} 排序权重未由本接口计算；rank 只回显调用方已确认结果。`,
  })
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
    const result = await selectLifestyleFactors(db, { userId, factors: body.factors })
    return NextResponse.json({
      ...result,
      catalog: factorCatalog(),
      isPlaceholder: true,
      note: `${LIFESTYLE_GENERAL_NOTE} 本次只做确定性选择与落库，不计算医学排序权重。`,
    })
  } catch (error) {
    return lifestyleErrorResponse(error)
  }
}
