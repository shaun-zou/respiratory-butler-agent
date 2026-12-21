/**
 * BE-07：可干预因素清单与主攻因素选择（FR-LIFE-01、FR-LIFE-07~11）。
 *
 * 职责：
 * - 校验 BE-07/上游规则给出的「信号、有效晚数、可执行、排序位次、来源、医嘱重点、拒绝状态」；
 * - 按确定性规则选出 1 个主攻因素 + 最多 2 个观察项，并写清「为什么先做这一件」与「其他先不动」；
 * - 调 DATA-03 `saveLifestyleFactors` 幂等落库（同内容不新增、不更新时间）。
 *
 * 明确不做：
 * - 不计算「证据强度 × 可控度 ÷ 执行成本」排序权重（DATA-03 §9 A-9、PRD 待确认问题 3）：
 *   `rank` 只接受调用方/医学已确认的结果；多候选但全部没有 `rank` 且无医嘱重点时，不指定主攻；
 * - 不做医学诊断、不做跨用户比较、不把未评估写成 false / 0。
 */

import type { Db } from '@/lib/db/client'
import type {
  LifestyleFactorCode,
  LifestyleFactorSignal,
  LifestyleFactorSource,
} from '@/lib/db/schema'
import {
  listLifestyleFactors,
  saveLifestyleFactors,
  type LifestyleFactorInput,
  type LifestyleFactorRow,
  type LifestyleFactorSaveResult,
} from '@/lib/lifestyle/factors'
import { LIFESTYLE_FACTOR_ORDER } from '@/lib/lifestyle/library'
import {
  INSUFFICIENT_DATA_NOTE,
  NO_PRIMARY_NOTE,
  PARKED_NOTE,
  defaultObservationReason,
  defaultSelectionReason,
} from '@/lib/lifestyle/copy'
import { invalidInput } from '@/lib/lifestyle/errors'

export interface FactorAssessmentInput {
  factor: LifestyleFactorCode
  /** 有信号 / 无信号 / 数据不足 / 单晚孤例 / 设备不支持；未评估为 null */
  signal?: LifestyleFactorSignal | null
  /** 参与判定的有效晚数；无数据 null，不写 0 */
  evidenceNights?: number | null
  /** 是否存在可执行动作；未评估 null */
  actionable?: boolean | null
  /** 已确认的排序位次（1 起）；本服务不计算权重 */
  rank?: number | null
  selectionReason?: string | null
  source?: LifestyleFactorSource | null
  /** 医嘱指定重点，最高优先级 */
  doctorPriority?: boolean
  /** 用户明确拒绝该因素（本季度不再主动提起） */
  excluded?: boolean
  excludedUntil?: string | null
  excludedReason?: string | null
}

export interface FactorSelectionInput {
  userId: string
  factors: FactorAssessmentInput[]
}

export interface FactorSelectionResult {
  userId: string
  primaryFactor: LifestyleFactorCode | null
  observationFactors: LifestyleFactorCode[]
  selectionReason: string | null
  parkedNote: string
  /** caller：来自调用方 rank；doctor：医嘱重点；single_candidate：只有一个可选项；none：无主攻 */
  rankingSource: 'caller' | 'doctor' | 'single_candidate' | 'none'
  factors: LifestyleFactorRow[]
  persisted: LifestyleFactorSaveResult
  /** 排序权重待医学确认时明确回显，不假装已计算 */
  rankNote: string | null
}

const RANK_NOTE =
  '排序权重（证据强度 × 可控度 ÷ 执行成本）未由本服务计算；rank 只接受已确认结果（DATA-03 A-9 / D-10）。'

function assertAssessment(input: FactorAssessmentInput): void {
  if (!LIFESTYLE_FACTOR_ORDER.includes(input.factor)) {
    throw invalidInput(`未知的生活方式因素：${input.factor}`)
  }
  if (input.evidenceNights !== undefined && input.evidenceNights !== null) {
    if (!Number.isInteger(input.evidenceNights) || input.evidenceNights <= 0) {
      throw invalidInput(`evidenceNights 必须是正整数或 null（缺失不写 0）：${input.evidenceNights}`)
    }
  }
  if (input.rank !== undefined && input.rank !== null) {
    if (!Number.isInteger(input.rank) || input.rank <= 0) {
      throw invalidInput(`rank 必须是正整数或 null：${input.rank}`)
    }
  }
  if (input.actionable !== undefined && input.actionable !== null && typeof input.actionable !== 'boolean') {
    throw invalidInput('actionable 必须是布尔值或 null')
  }
  if (input.doctorPriority !== undefined && typeof input.doctorPriority !== 'boolean') {
    throw invalidInput('doctorPriority 必须是布尔值')
  }
  if (input.excluded !== undefined && typeof input.excluded !== 'boolean') {
    throw invalidInput('excluded 必须是布尔值')
  }
}

/** 按因素码固定顺序兜底，避免依赖调用方数组顺序 */
function orderOf(factor: LifestyleFactorCode): number {
  return LIFESTYLE_FACTOR_ORDER.indexOf(factor)
}

/** 有效晚数不足 3 晚时不能下主攻结论（PRD FR-LIFE-01 异常分支） */
function hasEnoughNights(input: FactorAssessmentInput): boolean {
  return typeof input.evidenceNights === 'number' && input.evidenceNights >= 3
}

/** 可作为主攻：未拒绝、有信号、可执行、有效晚数 ≥3 */
function eligibleForPrimary(input: FactorAssessmentInput): boolean {
  if (input.excluded === true) return false
  if (input.signal !== 'present') return false
  if (input.actionable !== true) return false
  return hasEnoughNights(input)
}

/** 可作为观察：未拒绝，且不是「无信号」或「设备不支持」 */
function eligibleForObservation(input: FactorAssessmentInput): boolean {
  if (input.excluded === true) return false
  if (input.signal === null || input.signal === undefined) return false
  return input.signal === 'present' || input.signal === 'insufficient' || input.signal === 'single_night'
}

function byRankThenFactor(a: FactorAssessmentInput, b: FactorAssessmentInput): number {
  const rankA = a.rank ?? Number.MAX_SAFE_INTEGER
  const rankB = b.rank ?? Number.MAX_SAFE_INTEGER
  if (rankA !== rankB) return rankA - rankB
  return orderOf(a.factor) - orderOf(b.factor)
}

/** 无主攻时的解释：只有确实不足 3 晚才说「数据不足」，否则说明排序待确认 */
function parkedNoteFor(assessments: FactorAssessmentInput[]): string {
  const enoughButUnranked = assessments.some(
    (item) =>
      item.excluded !== true &&
      item.signal === 'present' &&
      item.actionable === true &&
      hasEnoughNights(item),
  )
  if (enoughButUnranked) return NO_PRIMARY_NOTE
  const anyShort = assessments.some(
    (item) => typeof item.evidenceNights === 'number' && item.evidenceNights < 3,
  )
  return anyShort ? INSUFFICIENT_DATA_NOTE : NO_PRIMARY_NOTE
}

/**
 * 选择主攻因素（纯函数，便于单测与回放）。
 *
 * 决策顺序：
 * 1. 医嘱指定重点（doctorPriority）且有效晚数 ≥3、有信号、可执行：最高优先级；多个按 rank/因素码；
 * 2. 其余可主攻候选中，若只有一个：直接选它（无需权重）；
 * 3. 多个候选：必须有已确认 rank，取最小；全部无 rank 则不指定主攻（不自行计算权重）；
 * 4. 无主攻：只保留观察项，`selectionReason=null`，`parkedNote` 明确数据不足。
 */
export function choosePrimaryFactor(inputs: FactorAssessmentInput[]): {
  primary: FactorAssessmentInput | null
  rankingSource: FactorSelectionResult['rankingSource']
} {
  const eligible = inputs.filter(eligibleForPrimary)
  const doctor = eligible.filter((item) => item.doctorPriority === true)
  if (doctor.length === 1) {
    return { primary: doctor[0]!, rankingSource: 'doctor' }
  }
  if (doctor.length > 1) {
    const rankedDoctor = doctor.filter((item) => typeof item.rank === 'number').sort(byRankThenFactor)
    // 多个医嘱重点且都无 rank：不静默按因素码取舍，保留 rankNote 等人工确认
    if (rankedDoctor.length === 0) return { primary: null, rankingSource: 'none' }
    return { primary: rankedDoctor[0]!, rankingSource: 'doctor' }
  }
  if (eligible.length === 0) return { primary: null, rankingSource: 'none' }
  if (eligible.length === 1) {
    return { primary: eligible[0]!, rankingSource: 'single_candidate' }
  }
  const ranked = eligible.filter((item) => typeof item.rank === 'number')
  if (ranked.length === 0) return { primary: null, rankingSource: 'none' }
  ranked.sort(byRankThenFactor)
  return { primary: ranked[0]!, rankingSource: 'caller' }
}

function toFactorInput(
  item: FactorAssessmentInput,
  role: LifestyleFactorInput['role'],
  reason: string | null,
): LifestyleFactorInput {
  return {
    factor: item.factor,
    role,
    signal: item.signal ?? null,
    evidenceNights: item.evidenceNights ?? null,
    actionable: item.actionable ?? null,
    rank: item.rank ?? null,
    selectionReason: reason,
    source: item.source ?? null,
    doctorPriority: item.doctorPriority ?? false,
    excludedUntil: item.excludedUntil ?? null,
    excludedReason: item.excludedReason ?? null,
  }
}

/**
 * 选择并落库因素（FR-LIFE-01）。
 *
 * 同一批内同因素后者覆盖前者（沿用数据层幂等口径）；主攻最多 1 个、观察最多 2 个。
 */
export async function selectLifestyleFactors(
  db: Db,
  input: FactorSelectionInput,
): Promise<FactorSelectionResult> {
  if (typeof input.userId !== 'string' || input.userId.trim() === '') {
    throw invalidInput('userId 不能为空')
  }
  if (!Array.isArray(input.factors) || input.factors.length === 0) {
    throw invalidInput('factors 不能为空')
  }
  for (const item of input.factors) assertAssessment(item)

  const deduped = new Map<LifestyleFactorCode, FactorAssessmentInput>()
  for (const item of input.factors) deduped.set(item.factor, item)
  const assessments = [...deduped.values()]

  const { primary, rankingSource } = choosePrimaryFactor(assessments)
  const primaryFactor = primary?.factor ?? null

  const observations = assessments
    .filter((item) => item.factor !== primaryFactor && eligibleForObservation(item))
    .sort(byRankThenFactor)
    .slice(0, 2)
  const observationFactors = observations.map((item) => item.factor)

  const rows: LifestyleFactorInput[] = []
  for (const item of assessments) {
    if (item.excluded === true) {
      rows.push(toFactorInput(item, 'excluded', item.excludedReason ?? null))
      continue
    }
    if (item.factor === primaryFactor) {
      rows.push(
        toFactorInput(
          item,
          'primary',
          item.selectionReason?.trim() ? item.selectionReason : defaultSelectionReason(item.factor),
        ),
      )
      continue
    }
    if (observationFactors.includes(item.factor)) {
      rows.push(
        toFactorInput(
          item,
          'observation',
          item.selectionReason?.trim() ? item.selectionReason : defaultObservationReason(item.factor),
        ),
      )
      continue
    }
    rows.push(toFactorInput(item, 'not_selected', item.selectionReason ?? null))
  }

  // 未在本批传入的既有因素：除用户已拒绝外一律降为 not_selected，避免旧观察项残留超过 2 个。
  // 数据层只负责「写入主攻时降级其他主攻」，不负责清理未传入的观察项。
  const existingRows = await listLifestyleFactors(db, input.userId)
  const provided = new Set(assessments.map((item) => item.factor))
  for (const row of existingRows) {
    if (provided.has(row.factor)) continue
    rows.push({
      factor: row.factor,
      role: row.role === 'excluded' ? 'excluded' : 'not_selected',
      signal: row.signal,
      evidenceNights: row.evidenceNights,
      actionable: row.actionable,
      rank: row.rank,
      selectionReason: row.role === 'excluded' ? row.excludedReason : null,
      source: row.source,
      doctorPriority: row.doctorPriority,
      excludedUntil: row.excludedUntil,
      excludedReason: row.excludedReason,
    })
  }

  const persisted = await saveLifestyleFactors(db, input.userId, rows)
  const stored = await listLifestyleFactors(db, input.userId)

  const selectionReason = primaryFactor
    ? rows.find((row) => row.factor === primaryFactor)?.selectionReason ?? null
    : null
  const parkedNote = primaryFactor ? PARKED_NOTE : parkedNoteFor(assessments)

  return {
    userId: input.userId,
    primaryFactor,
    observationFactors,
    selectionReason,
    parkedNote,
    rankingSource,
    factors: stored,
    persisted,
    rankNote: rankingSource === 'none' ? RANK_NOTE : null,
  }
}

/** 读取当前因素选择（主攻 + 观察项）；未选择时给 null / []，不写 0 */
export async function loadFactorSelection(
  db: Db,
  userId: string,
): Promise<{
  userId: string
  primaryFactor: LifestyleFactorCode | null
  observationFactors: LifestyleFactorCode[]
  selectionReason: string | null
  parkedNote: string | null
  factors: LifestyleFactorRow[]
}> {
  const factors = await listLifestyleFactors(db, userId)
  const primary = factors.find((row) => row.role === 'primary') ?? null
  const observations = factors
    .filter((row) => row.role === 'observation')
    .sort((a, b) => orderOf(a.factor) - orderOf(b.factor))
    .slice(0, 2)
  return {
    userId,
    primaryFactor: primary?.factor ?? null,
    observationFactors: observations.map((row) => row.factor),
    selectionReason: primary?.selectionReason ?? null,
    parkedNote: primary
      ? PARKED_NOTE
      : factors.length > 0
        ? parkedNoteFor(
            factors.map((row) => ({
              factor: row.factor,
              signal: row.signal,
              evidenceNights: row.evidenceNights,
              actionable: row.actionable,
              excluded: row.role === 'excluded',
            })),
          )
        : null,
    factors,
  }
}
