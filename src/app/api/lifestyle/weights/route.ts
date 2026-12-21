/**
 * 生活方式体重序列接口（BE-07；FR-LIFE-09）。
 *
 * GET  /api/lifestyle/weights  按测量日读取体重序列（支持 from/to 区间）
 * POST /api/lifestyle/weights  幂等写入体重记录（同日同来源只保留 1 行）
 *
 * 口径：复用 DATA-03 `recordWeight` / `listWeightSeries` 的唯一键与幂等；
 * `weightKg=null` 表示缺失、允许写入，0/负数拒绝；缺失日期不补点、不写 0；
 * 只做行为层体重记录，不存热量、代餐、药物或减重处方。
 * 初始化统一走 `getSeededRuntimeDb()`；无新增表/列（复用 0012）。
 */

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getSeededRuntimeDb } from '@/lib/db/runtime'
import { SEED_USER_ID } from '@/lib/db/seed'
import {
  LIFESTYLE_WEIGHT_SOURCES,
  type LifestyleWeightSource,
} from '@/lib/db/schema'
import { listWeightSeries, recordWeight } from '@/lib/lifestyle/weights'
import { LIFESTYLE_GENERAL_NOTE } from '@/lib/lifestyle/copy'
import { invalidInput } from '@/lib/lifestyle/errors'
import { lifestyleErrorResponse } from '@/app/api/lifestyle/shared'

const DATE_VALUES = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const SOURCE_VALUES = LIFESTYLE_WEIGHT_SOURCES as unknown as [
  LifestyleWeightSource,
  ...LifestyleWeightSource[],
]

const Query = z.object({
  userId: z.string().min(1).max(120).optional(),
  from: DATE_VALUES.optional(),
  to: DATE_VALUES.optional(),
})

const Body = z.object({
  userId: z.string().min(1).max(120).optional(),
  measuredDate: DATE_VALUES,
  /** 缺失写 null；0/负数由 zod 直接拒绝 */
  weightKg: z.number().positive().finite().nullable().optional(),
  source: z.enum(SOURCE_VALUES),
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
    if (q.from !== undefined && q.to !== undefined && q.from > q.to) {
      throw invalidInput(`from 不能晚于 to：${q.from} > ${q.to}`)
    }
    const { db } = await getSeededRuntimeDb()
    const series = await listWeightSeries(db, { userId, from: q.from, to: q.to })
    return NextResponse.json({
      userId,
      from: q.from ?? null,
      to: q.to ?? null,
      series: series.map((row) => ({
        id: row.id,
        measuredDate: row.measuredDate,
        weightKg: row.weightKg,
        source: row.source,
        createdAt: row.createdAt.toISOString(),
      })),
      isPlaceholder: true,
      note: `${LIFESTYLE_GENERAL_NOTE} 缺失体重为 null，不写 0、不补点、不前向填充。`,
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
    const result = await recordWeight(db, {
      userId,
      measuredDate: body.measuredDate,
      weightKg: body.weightKg ?? null,
      source: body.source,
    })
    return NextResponse.json({
      userId,
      action: result.action,
      record: {
        id: result.record.id,
        measuredDate: result.record.measuredDate,
        weightKg: result.record.weightKg,
        source: result.record.source,
        createdAt: result.record.createdAt.toISOString(),
      },
      isPlaceholder: true,
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    // 数据层只做格式/取值校验，这类错误统一映射 400；其他错误仍按 500 处理
    if (message.includes('必须是') || message.includes('不是合法')) {
      return lifestyleErrorResponse(invalidInput(message))
    }
    return lifestyleErrorResponse(error)
  }
}
