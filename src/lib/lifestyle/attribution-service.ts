/**
 * BE-07：干预效果归因读取（FR-LIFE-13/14）。
 *
 * 数据层只存三段对照与结论；本服务负责：
 * - 固定回显 `notCausal=true` 与「观察到变化，不构成因果结论」；
 * - 缺失字段一律 null（不写 0），并显式列出缺失项；
 * - 样本晚数 <3 时只给「只展示趋势」的说明，不判断效果；
 * - 可从打卡记录计算执行情况（执行段），中间/结果指标仍由上游指标层传入，不在此计算。
 *
 * 不做：因果推断、疗效承诺、跨用户比较、诊断分级。
 */

import type { Db } from '@/lib/db/client'
import type {
  LifestyleAttributionConclusion,
  LifestyleFactorCode,
} from '@/lib/db/schema'
import {
  listLifestyleAttributions,
  listLifestyleAttributionsByFactor,
  saveLifestyleAttribution,
  type LifestyleAttributionAction,
  type LifestyleAttributionRow,
} from '@/lib/lifestyle/attributions'
import { loadLifestylePlanBundle } from '@/lib/lifestyle/plans'
import { computeCompletionForPeriod } from '@/lib/lifestyle/plan-service'
import { causalLabelFor } from '@/lib/lifestyle/copy'
import { invalidInput, planNotFound } from '@/lib/lifestyle/errors'
import { assertDateRange, assertFactor } from '@/lib/lifestyle/shared'

export interface AttributionView {
  id: number
  factor: LifestyleFactorCode
  periodStart: string
  periodEnd: string
  execution: Record<string, unknown> | null
  intermediateMetrics: Record<string, unknown> | null
  resultMetrics: Record<string, unknown> | null
  sampleNights: number | null
  executionWeeks: number | null
  comparable: boolean | null
  confounders: string[] | null
  conclusion: LifestyleAttributionConclusion | null
  conclusionNote: string | null
  nextAction: string | null
  review: Record<string, unknown> | null
  /** 固定 true：界面必须标注「不构成因果结论」 */
  notCausal: true
  /** 按有效结论返回四态标注（observed / not_observed / insufficient_sample / cannot_attribute） */
  causalLabel: string
  conclusionLabel: string | null
  sampleNote: string
  confoundersNote: string
  /** 缺失字段名：界面可折叠显示「暂无记录」，不补 0 */
  missingFields: string[]
  revision: number
  attributionKey: string
  updatedAt: Date
}

const CONCLUSION_LABELS: Record<LifestyleAttributionConclusion, string> = {
  observed: '观察到变化',
  not_observed: '未观察到变化',
  cannot_attribute: '本期无法单独归因',
  insufficient_sample: '样本不足，只展示趋势',
}

function viewOf(row: LifestyleAttributionRow): AttributionView {
  const missingFields: string[] = []
  const scalar: Array<[string, unknown]> = [
    ['execution', row.execution],
    ['intermediateMetrics', row.intermediateMetrics],
    ['resultMetrics', row.resultMetrics],
    ['sampleNights', row.sampleNights],
    ['executionWeeks', row.executionWeeks],
    ['comparable', row.comparable],
    ['confounders', row.confounders],
    ['conclusion', row.conclusion],
    ['conclusionNote', row.conclusionNote],
    ['nextAction', row.nextAction],
    ['review', row.review],
  ]
  for (const [name, value] of scalar) {
    if (value === null) missingFields.push(name)
  }

  const sampleNote =
    row.sampleNights === null
      ? '样本晚数缺失，不判断效果。'
      : row.sampleNights < 3
        ? '样本晚数不足 3 晚，只展示趋势。'
        : `样本 ${row.sampleNights} 晚。`
  const sampleTooSmall = row.sampleNights === null || row.sampleNights < 3
  const contradictoryConclusion =
    sampleTooSmall && (row.conclusion === 'observed' || row.conclusion === 'not_observed')
  const conclusion = contradictoryConclusion ? 'insufficient_sample' : row.conclusion
  const conclusionNote = contradictoryConclusion ? null : row.conclusionNote
  if (conclusionNote === null && row.conclusionNote !== null) missingFields.push('conclusionNote')

  const confoundersNote =
    row.confounders === null
      ? '混杂因素未评估。'
      : row.confounders.length === 0
        ? '未记录到混杂因素。'
        : `同期存在其他变化：${row.confounders.join('、')}。`

  return {
    id: row.id,
    factor: row.factor,
    periodStart: row.periodStart,
    periodEnd: row.periodEnd,
    execution: row.execution,
    intermediateMetrics: row.intermediateMetrics,
    resultMetrics: row.resultMetrics,
    sampleNights: row.sampleNights,
    executionWeeks: row.executionWeeks,
    comparable: row.comparable,
    confounders: row.confounders,
    conclusion,
    conclusionNote,
    nextAction: row.nextAction,
    review: row.review,
    notCausal: true,
    causalLabel: causalLabelFor(conclusion, row.sampleNights),
    conclusionLabel: conclusion === null ? null : CONCLUSION_LABELS[conclusion],
    sampleNote,
    confoundersNote,
    missingFields,
    revision: row.revision,
    attributionKey: row.attributionKey,
    updatedAt: row.updatedAt,
  }
}

/** 读取归因（FR-LIFE-13）：固定 notCausal，不返回因果结论 */
export async function readLifestyleAttributions(
  db: Db,
  input: { userId: string; factor?: LifestyleFactorCode | null },
): Promise<AttributionView[]> {
  if (typeof input.userId !== 'string' || input.userId.trim() === '') {
    throw invalidInput('userId 不能为空')
  }
  const rows = input.factor
    ? await listLifestyleAttributionsByFactor(db, input.userId, input.factor)
    : await listLifestyleAttributions(db, input.userId)
  return rows.map(viewOf)
}

export interface SaveAttributionInput {
  userId: string
  planId?: number | null
  /** 与 planId 二选一；用于计算执行段 */
  weekStart?: string
  factor: LifestyleFactorCode
  periodStart: string
  periodEnd: string
  execution?: Record<string, unknown> | null
  intermediateMetrics?: Record<string, unknown> | null
  resultMetrics?: Record<string, unknown> | null
  sampleNights?: number | null
  executionWeeks?: number | null
  comparable?: boolean | null
  confounders?: string[] | null
  conclusion?: LifestyleAttributionConclusion | null
  conclusionNote?: string | null
  nextAction?: 'continue' | 'upgrade' | 'switch_factor' | 'pause' | null
  review?: Record<string, unknown> | null
  /** true 时从该周计划打卡计算执行段；无计划则执行段为 null，不补 0 */
  computeExecutionFromCheckins?: boolean
}

/**
 * 写归因/复盘（FR-LIFE-13/14）。
 *
 * `not_causal` 由数据层固定 true；本服务不改写结论，只把执行段补齐（如请求）。
 */
export async function saveLifestyleAttributionView(
  db: Db,
  input: SaveAttributionInput,
): Promise<{ attribution: AttributionView; action: LifestyleAttributionAction }> {
  if (typeof input.userId !== 'string' || input.userId.trim() === '') {
    throw invalidInput('userId 不能为空')
  }
  try {
    assertFactor(input.factor)
    assertDateRange(input.periodStart, input.periodEnd)
  } catch (error) {
    throw invalidInput(error instanceof Error ? error.message : String(error))
  }

  const sampleNights = input.sampleNights ?? null
  if (
    (sampleNights === null || sampleNights < 3) &&
    (input.conclusion === 'observed' || input.conclusion === 'not_observed')
  ) {
    throw invalidInput('样本晚数缺失或不足 3 晚时只允许 insufficient_sample / cannot_attribute，不能判断观察到变化')
  }

  let planId = input.planId ?? null
  let execution = input.execution ?? null
  if (input.computeExecutionFromCheckins) {
    if (!input.weekStart) throw invalidInput('计算执行段需要 weekStart')
    const bundle = await loadLifestylePlanBundle(db, {
      userId: input.userId,
      weekStart: input.weekStart,
    })
    if (!bundle) throw planNotFound()
    planId = bundle.plan.id
    const completion = computeCompletionForPeriod(
      bundle,
      input.periodStart,
      input.periodEnd,
    )
    execution = {
      taskCount: completion.taskCount,
      expectedTaskDays: completion.expectedTaskDays,
      checkedCount: completion.checkedCount,
      doneCount: completion.doneCount,
      alternativeCount: completion.alternativeCount,
      notDoneCount: completion.notDoneCount,
      completionRate: completion.completionRate,
    }
  }

  const saved = await saveLifestyleAttribution(db, {
    userId: input.userId,
    planId,
    factor: input.factor,
    periodStart: input.periodStart,
    periodEnd: input.periodEnd,
    execution,
    intermediateMetrics: input.intermediateMetrics ?? null,
    resultMetrics: input.resultMetrics ?? null,
    sampleNights,
    executionWeeks: input.executionWeeks ?? null,
    comparable: input.comparable ?? null,
    confounders: input.confounders ?? null,
    conclusion: input.conclusion ?? null,
    conclusionNote: input.conclusionNote ?? null,
    nextAction: input.nextAction ?? null,
    review: input.review ?? null,
  })

  return { attribution: viewOf(saved.attribution), action: saved.action }
}
