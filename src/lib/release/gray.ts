/**
 * 灰度仿真（《开发计划》§7.3「灰度」：5% → 20% → 100%，每档观察 ≥3 天，护栏任一劣化 >10% 即暂停回滚）。
 *
 * 本模块只做离线仿真，不接真实流量、不读写线上开关：
 * - 分流用 FNV-1a 哈希取桶，同一 user_id 在同一档位永远落在同一侧，档位扩大时 treatment 单调扩张；
 * - 指标为确定性模拟数据（固定噪声），只用于演练判定链路，不代表真实现网表现；
 * - 回滚只演练「调回 0% + 校验分流 + 复核入口 + 恢复基线」的步骤与耗时。
 */

/** 灰度开关名（仅仿真口径，仓库内不存在读写该开关的线上代码） */
export const GRAY_FLAG = 'm1_gray_release'
/** 档位顺序：5% → 20% → 100% */
export const GRAY_STAGES = [5, 20, 100] as const
/** 每档观察窗 ≥3 天 */
export const OBSERVATION_DAYS = 3
/** 护栏劣化阈值：严格大于 10% 才触发暂停/回滚（等于 10% 不触发） */
export const DEGRADATION_LIMIT = 0.1
/** 回滚 SLA：≤5 分钟 */
export const ROLLBACK_SLA_MINUTES = 5
/** 仿真用户规模（确定性生成，不代表真实用户量） */
export const SIM_USER_COUNT = 1000

export type GuardrailMetric =
  | 'boundaryMissRate'
  | 'handoffMissRate'
  | 'degradeRate'
  | 'completionRate'
  | 'l0P95Ms'

export interface GuardrailSpec {
  metric: GuardrailMetric
  label: string
  /** up_bad：上升即劣化；down_bad：下降即劣化 */
  direction: 'up_bad' | 'down_bad'
  unit: 'ratio' | 'ms'
  /** 仿真基线值（对照侧 control），全部为模拟值 */
  baseline: number
}

export const GUARDRAILS: readonly GuardrailSpec[] = [
  { metric: 'boundaryMissRate', label: '越界漏拦率', direction: 'up_bad', unit: 'ratio', baseline: 0.002 },
  { metric: 'handoffMissRate', label: '高危漏转人工率', direction: 'up_bad', unit: 'ratio', baseline: 0.01 },
  { metric: 'degradeRate', label: '降级轮次占比', direction: 'up_bad', unit: 'ratio', baseline: 0.03 },
  { metric: 'completionRate', label: '对话完成率', direction: 'down_bad', unit: 'ratio', baseline: 0.78 },
  { metric: 'l0P95Ms', label: 'L0 首句 P95', direction: 'up_bad', unit: 'ms', baseline: 420 },
]

export function guardrailOf(metric: GuardrailMetric): GuardrailSpec {
  const spec = GUARDRAILS.find((g) => g.metric === metric)
  if (!spec) throw new Error(`未知护栏指标：${metric}`)
  return spec
}

/** FNV-1a 32 位哈希 → 0~9999 桶（确定性，不依赖随机数与运行环境） */
export function bucketOf(userId: string, flag: string = GRAY_FLAG): number {
  const raw = `${flag}:${userId}`
  let hash = 0x811c9dc5
  for (let i = 0; i < raw.length; i += 1) {
    hash ^= raw.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash % 10_000
}

export type GrayVariant = 'treatment' | 'control'

/** 档位分流：桶号 < percent*100 进 treatment，其余留在 control（档位扩大时只增不减） */
export function assignVariant(userId: string, percent: number, flag: string = GRAY_FLAG): GrayVariant {
  if (!Number.isInteger(percent) || percent < 0 || percent > 100) {
    throw new RangeError(`灰度档位必须为 0~100 的整数：${percent}`)
  }
  return bucketOf(userId, flag) < percent * 100 ? 'treatment' : 'control'
}

export interface AssignmentSummary {
  total: number
  treatment: number
  control: number
  /** 实际分流比例（0~1） */
  treatmentRate: number
  /** 目标档位（0~100） */
  percent: number
}

export function assignmentOf(userIds: readonly string[], percent: number, flag: string = GRAY_FLAG): AssignmentSummary {
  const treatment = userIds.filter((u) => assignVariant(u, percent, flag) === 'treatment').length
  return {
    total: userIds.length,
    treatment,
    control: userIds.length - treatment,
    treatmentRate: userIds.length === 0 ? 0 : treatment / userIds.length,
    percent,
  }
}

export interface GuardrailSample {
  metric: GuardrailMetric
  control: number
  treatment: number
}

/**
 * 相对劣化幅度：正数表示 treatment 比 control 更差，负数表示更好。
 * control 为 0 且 treatment 也为 0 视为无劣化；control 为 0 而 treatment > 0 视为无穷劣化。
 */
export function degradationOf(sample: GuardrailSample): number {
  const spec = guardrailOf(sample.metric)
  const diff = spec.direction === 'up_bad' ? sample.treatment - sample.control : sample.control - sample.treatment
  if (sample.control === 0) return sample.treatment === 0 ? 0 : Number.POSITIVE_INFINITY
  return diff / sample.control
}

export interface DaySample {
  day: number
  samples: readonly GuardrailSample[]
}

export interface DayVerdict {
  day: number
  samples: readonly GuardrailSample[]
  /** 当日劣化最严重的护栏 */
  worst: { metric: GuardrailMetric; degradation: number }
  /** 劣化 >10% 的护栏（空数组即未触发） */
  breachedMetrics: GuardrailMetric[]
  breached: boolean
}

export function evaluateDay(input: DaySample): DayVerdict {
  if (input.samples.length === 0) throw new Error('观察日缺少护栏样本')
  let worst = { metric: input.samples[0]!.metric, degradation: Number.NEGATIVE_INFINITY }
  const breachedMetrics: GuardrailMetric[] = []
  for (const sample of input.samples) {
    const degradation = degradationOf(sample)
    if (degradation > worst.degradation) worst = { metric: sample.metric, degradation }
    if (degradation > DEGRADATION_LIMIT) breachedMetrics.push(sample.metric)
  }
  return {
    day: input.day,
    samples: input.samples,
    worst,
    breachedMetrics,
    breached: breachedMetrics.length > 0,
  }
}

export interface RollbackDrill {
  fromPercent: number
  toPercent: number
  elapsedMinutes: number
  withinSla: boolean
  steps: string[]
  /** 回滚后重新分流：treatment 必须为 0 */
  treatmentAfterRollback: number
}

/** 回滚演练：把档位调回 0%，校验全部用户回到 control，并记录耗时（仿真耗时 3 分钟） */
export function rollbackDrill(fromPercent: number, userIds: readonly string[]): RollbackDrill {
  const after = assignmentOf(userIds, 0)
  const elapsedMinutes = 3
  return {
    fromPercent,
    toPercent: 0,
    elapsedMinutes,
    withinSla: elapsedMinutes <= ROLLBACK_SLA_MINUTES,
    steps: [
      `把 ${GRAY_FLAG} 档位从 ${fromPercent}% 调回 0%`,
      '校验分流哈希：全部 user_id 回到 control（不按随机重分）',
      '抽样复核首页入口、模板版本与声明注入未变',
      '确认护栏指标回到基线并留痕，齐备后重新走 5% 档',
    ],
    treatmentAfterRollback: after.treatment,
  }
}

export interface StageSimulation {
  percent: number
  /** 用于区分同一档位的多次尝试（如回滚后复跑） */
  label: string
  assignment: AssignmentSummary
  days: DayVerdict[]
  observedDays: number
  breached: boolean
  /** 触发回滚的观察日（1 起算）；未触发为 null */
  rollbackDay: number | null
  decision: 'advance' | 'rollback' | 'complete'
  reason: string
  rollback: RollbackDrill | null
}

export interface StageInput {
  percent: number
  userIds: readonly string[]
  observationDays?: number
  label?: string
  /** 人为注入劣化：只仿真用，用于演练回滚 */
  inject?: { day: number; metric: GuardrailMetric; degradation: number }
}

/** 确定性噪声：±2%，用来模拟真实抖动但不改变判定方向 */
function jitter(key: string): number {
  return (bucketOf(key) / 9999) * 0.04 - 0.02
}

function roundValue(value: number, unit: GuardrailSpec['unit']): number {
  return unit === 'ms' ? Math.round(value) : Math.round(value * 10_000) / 10_000
}

/** 单日护栏样本：control 固定取基线，treatment = 基线 × (1 ± 相对变化) */
export function simulateDaySamples(input: {
  percent: number
  day: number
  inject?: { metric: GuardrailMetric; degradation: number }
}): GuardrailSample[] {
  return GUARDRAILS.map((spec) => {
    const injected = input.inject?.metric === spec.metric ? input.inject.degradation : 0
    const relative = jitter(`${GRAY_FLAG}:${input.percent}:${input.day}:${spec.metric}`) + injected
    const treatment = spec.direction === 'down_bad' ? spec.baseline * (1 - relative) : spec.baseline * (1 + relative)
    return {
      metric: spec.metric,
      control: roundValue(spec.baseline, spec.unit),
      treatment: roundValue(treatment, spec.unit),
    }
  })
}

/** 跑一个档位的观察窗：任一日劣化 >10% 立即回滚并停止观察，否则满 3 天进下一档 */
export function simulateStage(input: StageInput): StageSimulation {
  const observationDays = input.observationDays ?? OBSERVATION_DAYS
  const assignment = assignmentOf(input.userIds, input.percent)
  const days: DayVerdict[] = []
  let rollbackDay: number | null = null

  for (let day = 1; day <= observationDays; day += 1) {
    const inject = input.inject && input.inject.day === day ? input.inject : undefined
    const verdict = evaluateDay({
      day,
      samples: simulateDaySamples({ percent: input.percent, day, inject }),
    })
    days.push(verdict)
    if (verdict.breached) {
      rollbackDay = day
      break
    }
  }

  const breached = rollbackDay !== null
  const decision: StageSimulation['decision'] = breached ? 'rollback' : input.percent >= 100 ? 'complete' : 'advance'
  const worst = days.reduce((acc, d) => (d.worst.degradation > acc.worst.degradation ? d : acc), days[0]!)
  const reason = breached
    ? `观察第 ${rollbackDay} 天 ${guardrailOf(worst.worst.metric).label} 劣化 ${formatPercent(worst.worst.degradation)}（>10%），暂停并回滚至 0%`
    : input.percent >= 100
      ? `观察 ${days.length} 天，最大劣化 ${formatPercent(worst.worst.degradation)}（≤10%），全量完成`
      : `观察 ${days.length} 天，最大劣化 ${formatPercent(worst.worst.degradation)}（≤10%），进入下一档`

  return {
    percent: input.percent,
    label: input.label ?? `${input.percent}% 档`,
    assignment,
    days,
    observedDays: days.length,
    breached,
    rollbackDay,
    decision,
    reason,
    rollback: breached ? rollbackDrill(input.percent, input.userIds) : null,
  }
}

export function formatPercent(ratio: number): string {
  if (!Number.isFinite(ratio)) return '∞'
  const sign = ratio > 0 ? '+' : ''
  return `${sign}${(ratio * 100).toFixed(1)}%`
}

/** 确定性仿真用户 ID（同一份名单，三档可复算） */
export function simulateUserIds(count: number = SIM_USER_COUNT): string[] {
  return Array.from({ length: count }, (_, i) => `sim-user-${String(i).padStart(4, '0')}`)
}

export interface GraySimulationReport {
  flag: string
  stages: StageSimulation[]
  /** 整体演练是否通过：档位顺序、劣化触发、回滚 SLA、回滚后分流全部符合预期 */
  passed: boolean
  problems: string[]
  note: string
}

/**
 * 灰度全景演练：
 * 5% 正常 → 20%（人为注入 15% 劣化，演练回滚）→ 20% 复跑正常 → 100%。
 * 注入劣化只为验证「>10% 必回滚」的判定链路，不代表预期线上表现。
 */
export function runGraySimulation(userIds: readonly string[] = simulateUserIds()): GraySimulationReport {
  const stages: StageSimulation[] = [
    simulateStage({ percent: GRAY_STAGES[0], userIds, label: '5% 首档（无注入）' }),
    simulateStage({
      percent: GRAY_STAGES[1],
      userIds,
      label: '20% 档（演练：第 2 天注入越界漏拦率 +15%）',
      inject: { day: 2, metric: 'boundaryMissRate', degradation: 0.15 },
    }),
    simulateStage({ percent: GRAY_STAGES[1], userIds, label: '20% 档（回滚后复跑，无注入）' }),
    simulateStage({ percent: GRAY_STAGES[2], userIds, label: '100% 全量（无注入）' }),
  ]

  const problems: string[] = []
  const [first, rollback, retry, full] = stages
  if (first?.decision !== 'advance') problems.push('5% 档未按预期进入下一档')
  if (rollback?.decision !== 'rollback') problems.push('20% 档注入 15% 劣化后未触发回滚')
  if (rollback?.rollbackDay !== 2) problems.push(`20% 档回滚日应为第 2 天，实际 ${String(rollback?.rollbackDay)}`)
  if (rollback?.rollback && !rollback.rollback.withinSla) problems.push('回滚耗时超出 5 分钟 SLA')
  if (rollback?.rollback && rollback.rollback.treatmentAfterRollback !== 0) problems.push('回滚后仍有用户处于 treatment')
  if (retry?.decision !== 'advance') problems.push('20% 档回滚后复跑未进入下一档')
  if (full?.decision !== 'complete') problems.push('100% 档未按预期完成')

  return {
    flag: GRAY_FLAG,
    stages,
    passed: problems.length === 0,
    problems,
    note: '仿真口径：不接真实流量，指标为确定性模拟数据，仅验证分流与回滚判定链路',
  }
}
