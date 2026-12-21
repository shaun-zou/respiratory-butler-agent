/**
 * FE-07：生活方式 P1 页面视图模型与纯函数（PG-16；FR-LIFE-01~13；AC-20a）。
 *
 * 只做三件事：
 * 1. 把 BE-07 `/api/lifestyle/*` 的响应映射成页面可渲染的视图字段；
 * 2. 把「因素选择」控件翻译成 `POST /api/lifestyle/factors` 的既有入参；
 * 3. 统一缺失口径（null → 「暂无数据」）与状态/难度/归因文案。
 *
 * 边界：
 * - 不改变 BE-07 契约与判定，不计算排序权重、不计算完成率、不生成归因结论；
 * - 不做疗效承诺、不做诊断、不做跨用户比较；归因固定「不构成因果结论」；
 * - 缺失一律 null，不用 0 冒充；真实计数 0 保留为 0（AC-09）。
 */

import type {
  LifestyleAttributionConclusion,
  LifestyleCheckinStatus,
  LifestyleFactorCode,
  LifestyleFactorSignal,
  LifestylePlanStatus,
  LifestyleTaskStatus,
  LifestyleWeightSource,
} from '@/lib/db/schema'
import { LIFESTYLE_FACTOR_LABELS } from '@/lib/lifestyle/library'
import { NO_CAUSAL_LABEL } from '@/lib/lifestyle/copy'
import { addDays, localDateKey, parseLocalDate } from '@/lib/lifestyle/calendar'

/** 缺失统一展示文案；页面任何位置都不写 0 代替缺失 */
export const NO_DATA = '暂无数据'

/** 六类因素固定顺序（与 BE-07 目录一致） */
export const FACTOR_ORDER: LifestyleFactorCode[] = [
  'weight',
  'alcohol_sedative',
  'position',
  'congestion_allergy',
  'sleep_regularity',
  'exercise_timing',
]

/**
 * 因素选择控件：把「用户自述的记录情况」翻译成 BE-07 的确定性入参。
 * 页面不读取设备数据，也不替用户判断信号；`sufficient` 只表示「用户说最近有 3 晚以上记录」。
 */
export type FactorChoiceKey = 'ignore' | 'sufficient' | 'insufficient' | 'unsupported' | 'excluded'

export const FACTOR_CHOICES: ReadonlyArray<{
  key: FactorChoiceKey
  label: string
  /** 选项说明，直接展示给用户，避免把自述说成设备结论 */
  hint: string
}> = [
  { key: 'ignore', label: '本周不考虑', hint: '不提交这个因素；已有记录保留。' },
  { key: 'sufficient', label: '有 3 晚以上记录（自述）', hint: '可能成为本周主攻；是否主攻仍按服务端确定性规则。' },
  { key: 'insufficient', label: '记录不足 3 晚', hint: '只进入观察，不下主攻结论。' },
  { key: 'unsupported', label: '设备无法记录', hint: '不生成该类微任务，也不下结论。' },
  { key: 'excluded', label: '本季度先不主动提', hint: '会记录拒绝；本季度不再主动作为主攻或观察项。' },
]

export const DEFAULT_FACTOR_CHOICE: FactorChoiceKey = 'ignore'

/** 因素选择控件 → POST /api/lifestyle/factors 的单因素入参 */
export interface FactorPayloadItem {
  factor: LifestyleFactorCode
  signal?: LifestyleFactorSignal | null
  evidenceNights?: number | null
  actionable?: boolean | null
  source?: 'device' | 'self_report' | 'doctor' | 'mixed' | null
  excluded?: boolean
  excludedUntil?: string | null
  excludedReason?: string | null
}

/** 该日期所在季度的最后一天（本地日）；拒绝因素默认到本季度末 */
export function quarterEndDate(dateKey: string): string {
  const date = parseLocalDate(dateKey)
  const quarter = Math.floor(date.getMonth() / 3)
  const endMonth = quarter * 3 + 2
  const end = new Date(date.getFullYear(), endMonth + 1, 0, 12)
  return localDateKey(end)
}

/**
 * 单因素选择 → BE-07 入参；`ignore` 返回 null（调用方不提交该因素）。
 * `sufficient` 的 3 晚来自用户自述，`source='self_report'`，不冒充设备数据。
 */
export function factorPayload(
  factor: LifestyleFactorCode,
  choice: FactorChoiceKey,
  today: string,
): FactorPayloadItem | null {
  if (choice === 'ignore') return null
  if (choice === 'sufficient') {
    return {
      factor,
      signal: 'present',
      evidenceNights: 3,
      actionable: true,
      source: 'self_report',
    }
  }
  if (choice === 'insufficient') {
    return {
      factor,
      signal: 'insufficient',
      evidenceNights: null,
      actionable: true,
      source: 'self_report',
    }
  }
  if (choice === 'unsupported') {
    return {
      factor,
      signal: 'unsupported',
      evidenceNights: null,
      actionable: false,
      source: 'device',
    }
  }
  return {
    factor,
    signal: null,
    actionable: null,
    source: 'self_report',
    excluded: true,
    excludedUntil: quarterEndDate(today),
    excludedReason: '用户选择本季度先不主动提这个因素',
  }
}

/** 当前选择 → 页面控件状态；无法归类的按「记录不足 3 晚」保守展示 */
export function choicesFromRows(rows: FactorRowView[] | null | undefined): Record<string, FactorChoiceKey> {
  const choices: Record<string, FactorChoiceKey> = {}
  for (const row of rows ?? []) {
    if (row.role === 'excluded') {
      choices[row.factor] = 'excluded'
    } else if (row.signal === 'present' && typeof row.evidenceNights === 'number' && row.evidenceNights >= 3) {
      choices[row.factor] = 'sufficient'
    } else if (row.signal === 'unsupported') {
      choices[row.factor] = 'unsupported'
    } else if (row.role === 'primary' || row.role === 'observation') {
      choices[row.factor] = 'insufficient'
    } else {
      choices[row.factor] = 'ignore'
    }
  }
  return choices
}

// ---------------------------------------------------------------------------
// BE-07 响应视图（只声明页面用到的字段，日期统一为 ISO 字符串）
// ---------------------------------------------------------------------------

export interface FactorRowView {
  factor: LifestyleFactorCode
  role: 'primary' | 'observation' | 'not_selected' | 'excluded'
  signal: LifestyleFactorSignal | null
  evidenceNights: number | null
  actionable: boolean | null
  rank: number | null
  selectionReason: string | null
  source: string | null
  doctorPriority: boolean
  excludedUntil: string | null
  excludedReason: string | null
}

export interface FactorSelectionView {
  primaryFactor: LifestyleFactorCode | null
  observationFactors: LifestyleFactorCode[]
  selectionReason: string | null
  parkedNote: string | null
  factors: FactorRowView[]
}

export interface FactorCatalogLevelView {
  taskKey: string
  abilityLevel: number
  actionText: string
  estimatedMinutes: number
  timeAnchor: string
  requiresItems: boolean
  itemType: string | null
}

export interface FactorCatalogItemView {
  factor: LifestyleFactorCode
  label: string
  boundaries: string[]
  levels: FactorCatalogLevelView[]
}

export interface TaskView {
  id: number
  taskKey: string
  factor: LifestyleFactorCode
  actionText: string
  abilityLevel: number | null
  estimatedMinutes: number | null
  timeAnchor: string | null
  completionStandard: string | null
  fallbackAction: string | null
  requiresItems: boolean | null
  itemType: string | null
  status: LifestyleTaskStatus
  locked: boolean
}

export interface CompletionView {
  taskCount: number
  expectedTaskDays: number | null
  checkedCount: number
  doneCount: number
  alternativeCount: number
  notDoneCount: number
  completionRate: number | null
  elapsedDays: number | null
}

export interface PlanRowView {
  id: number
  weekStart: string
  status: LifestylePlanStatus
  statusReason: string | null
  primaryFactor: LifestyleFactorCode | null
  observationFactors: LifestyleFactorCode[]
  selectionReason: string | null
  parkedNote: string | null
  abilityLevel: number | null
  revision: number
  taskCount: number
  adjustmentReason: string | null
}

export interface PlanViewData {
  plan: PlanRowView
  currentTasks: TaskView[]
  tasks?: TaskView[]
  completion: CompletionView
  lockedTaskKeys: string[]
  copy: string
  lockedNote: string
}

export interface PlanSummaryView {
  id: number
  weekStart: string
  status: LifestylePlanStatus
  primaryFactor: LifestyleFactorCode | null
  revision: number
  taskCount: number
  abilityLevel: number | null
  /** 可恢复版本（升序、去重），来自 GET /plans 的 plans[].revisions */
  revisions: number[]
}

export interface CheckinView {
  id: number
  taskId: number
  checkinDate: string
  status: LifestyleCheckinStatus
  note: string | null
  evidenceStatus: string | null
  feedback: string | null
}

export interface EngagementView {
  weekStart: string | null
  planStatus: LifestylePlanStatus | null
  lastCheckinDate: string | null
  lastActivitySource: string | null
  daysWithoutCheckin: number | null
  interrupted: boolean
  moduleIdle: boolean
  /** 当前应展示的询问；无询问为 null */
  promptKind: 'interruption' | 'pause_resume' | null
  /** 确认标识，FE 原样回传；无询问为 null */
  ackKey: string | null
  /** 服务端是否已确认该询问；确认后 copy/options 为空 */
  acknowledged: boolean
  copy: string | null
  options: Array<{ key: string; label: string }>
  historicalCompletionRateShown: false
}

export interface WeightSeriesView {
  id: number
  measuredDate: string
  weightKg: number | null
  source: LifestyleWeightSource
  createdAt: string
}

export interface TipResultView {
  localDate: string | null
  tip: {
    taskId: number
    factor: LifestyleFactorCode
    factorLabel: string
    actionText: string
    timeAnchorLabel: string
  } | null
  delivered: boolean
  suppressReason: string | null
  copy: string
  quota: {
    counts: { deliveredToday: number | null; urgentToday: number | null; sameTypeToday: number | null }
    remaining: number | null
    urgentRemaining: number | null
    intensity: string
    dailyCap: number
    window: string | null
    localDate: string | null
  } | null
  delivery: { inApp: boolean; push: string; actuallyPushed: false } | null
}

export interface AttributionExecutionView {
  taskCount: number
  expectedTaskDays: number | null
  checkedCount: number
  doneCount: number
  alternativeCount: number
  notDoneCount: number
  completionRate: number | null
}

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
  notCausal: true
  causalLabel: string
  conclusionLabel: string | null
  sampleNote: string
  confoundersNote: string
  missingFields: string[]
  revision: number
}

// ---------------------------------------------------------------------------
// 展示文案
// ---------------------------------------------------------------------------

export const PLAN_STATUS_LABELS: Record<LifestylePlanStatus, string> = {
  active: '进行中',
  paused: '已暂停',
  completed: '已完成',
  ended: '已结束',
}

export const TASK_STATUS_LABELS: Record<LifestyleTaskStatus, string> = {
  active: '进行中',
  paused: '已暂停',
  retired: '已移除',
}

export const CHECKIN_STATUS_LABELS: Record<LifestyleCheckinStatus, string> = {
  done: '做到了',
  not_done: '没做到',
  alternative: '换了个做法',
}

const CHECKIN_STATUSES: LifestyleCheckinStatus[] = ['done', 'not_done', 'alternative']

export const WEIGHT_SOURCE_LABELS: Record<LifestyleWeightSource, string> = {
  manual: '手动录入',
  wearable: '设备同步',
}

export const WEIGHT_SOURCES: LifestyleWeightSource[] = ['manual', 'wearable']

export const CONCLUSION_LABELS: Record<LifestyleAttributionConclusion, string> = {
  observed: '观察到变化',
  not_observed: '未观察到变化',
  cannot_attribute: '本期无法单独归因',
  insufficient_sample: '样本不足，只展示趋势',
}

export const SAMPLE_SHORT_NOTE = '样本晚数不足 3 晚，只展示趋势，不判断效果。'

/** 归因固定标注：任何结论都必须同时展示，且样本不足时不得出现「观察到变化」 */
export const CAUSAL_LABEL = NO_CAUSAL_LABEL

/**
 * 归因结论 + 非因果标注（FR-LIFE-13）。
 *
 * BE-07 的 `causalLabel` 对所有结论都回「观察到变化，不构成因果结论」；
 * 为满足「样本不足只展示趋势」「未观察到变化 + 非因果」的展示口径，
 * 页面按 conclusion 覆盖这一句（只改展示，不改接口判定与落库）。
 */
export function attributionCausalLabel(
  conclusion: LifestyleAttributionConclusion | null,
  serverLabel?: string | null,
): string {
  if (conclusion === 'observed') return '观察到变化，不构成因果结论。'
  if (conclusion === 'not_observed') return '未观察到变化，不构成因果结论。'
  if (conclusion === 'insufficient_sample') return '样本不足，只展示趋势；不构成因果结论。'
  if (conclusion === 'cannot_attribute') return '本期不做因果结论。'
  return serverLabel || '不构成因果结论。'
}

const METRIC_LABELS: Record<string, string> = {
  ahi: 'AHI',
  leakP95: '漏气 P95',
  usageMinutes: '使用时长（分钟）',
  usageHours: '使用时长（小时）',
  spo2Avg: '平均血氧',
  spo2Min: '最低血氧',
  sideSleepRatio: '侧卧占比',
  supineEventIndex: '仰卧段事件指数',
  maskOffCount: '摘机次数',
  taskCount: '任务数',
  expectedTaskDays: '应打卡次数',
  checkedCount: '已打卡次数',
  doneCount: '做到次数',
  alternativeCount: '换做法次数',
  notDoneCount: '没做到次数',
  completionRate: '打卡完成率',
}

const MISSING_LABELS: Record<string, string> = {
  execution: '执行段',
  intermediateMetrics: '中间指标',
  resultMetrics: '结果指标',
  sampleNights: '样本晚数',
  executionWeeks: '执行周数',
  comparable: '可比性',
  confounders: '混杂因素',
  conclusion: '结论',
  conclusionNote: '结论说明',
  nextAction: '下一步',
  review: '阶段复盘',
}

export function metricLabel(key: string): string {
  return METRIC_LABELS[key] ?? key
}

export function missingFieldLabel(key: string): string {
  return MISSING_LABELS[key] ?? key
}

export function factorLabel(factor: LifestyleFactorCode | null): string {
  return factor ? LIFESTYLE_FACTOR_LABELS[factor] : NO_DATA
}

export function factorLabels(factors: LifestyleFactorCode[]): string {
  return factors.length > 0 ? factors.map((factor) => LIFESTYLE_FACTOR_LABELS[factor]).join('、') : NO_DATA
}

/** 周区间：12月21日–12月27日；非法输入原样回显，不编造日期 */
export function weekRangeLabel(weekStart: string): string {
  const end = addDays(weekStart, 6)
  return dateRangeLabel(weekStart, end)
}

/** 日期区间：同一天只写一个日期，减少 320 + 1.5 倍字号下的换行 */
export function dateRangeLabel(start: string, end: string): string {
  const startDate = parseLocalDate(start)
  const endDate = parseLocalDate(end)
  const startLabel = `${startDate.getMonth() + 1}月${startDate.getDate()}日`
  if (start === end) return startLabel
  return `${startLabel}–${endDate.getMonth() + 1}月${endDate.getDate()}日`
}

/** 证据模式展示：2026-12-21 19:30 (+08:00)，避免原始 ISO 在窄屏被从年份中间折断 */
export function atDisplayLabel(at: string): string {
  const match = at.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/)
  if (!match) return at
  return `${match[1]} ${match[2]} (${match[3]})`
}

/** 证据模式/当前日：本地日；非法输入回退当天 */
export function todayKey(at: string | null): string {
  if (at) {
    const parsed = new Date(at)
    if (!Number.isNaN(parsed.getTime())) return localDateKey(parsed)
  }
  return localDateKey(new Date())
}

/** 完成率小数 → 百分比；null 不写 0 */
export function percentLabel(rate: number | null): string {
  return rate === null ? NO_DATA : `${Math.round(rate * 100)}%`
}

export function minutesLabel(minutes: number | null): string {
  return minutes === null ? NO_DATA : `${minutes} 分钟`
}

export function levelLabel(level: number | null): string {
  return level === null ? NO_DATA : `${level} 级`
}

export function evidenceNightsLabel(nights: number | null): string {
  return nights === null ? NO_DATA : `${nights} 晚`
}

export function sampleNightsLabel(nights: number | null): string {
  return nights === null ? NO_DATA : `${nights} 晚`
}

/** 体重数值：缺失（null）显示「暂无数据」，真实数值保留一位小数，不写 0 */
export function weightKgLabel(value: number | null): string {
  return value === null ? NO_DATA : `${value.toFixed(1)} kg`
}

/** 体重序列按测量日倒序；同日多来源保留接口原顺序 */
export function weightSeriesDesc(rows: WeightSeriesView[]): WeightSeriesView[] {
  return [...rows].sort((a, b) => {
    if (a.measuredDate !== b.measuredDate) return a.measuredDate < b.measuredDate ? 1 : -1
    return b.id - a.id
  })
}

/** 可恢复版本：只保留小于当前 revision 的历史版本（升序） */
export function restoreRevisions(revisions: number[], currentRevision: number): number[] {
  return [...new Set(revisions.filter((revision) => revision < currentRevision))].sort((a, b) => a - b)
}

export function comparableLabel(value: boolean | null): string {
  if (value === null) return NO_DATA
  return value ? '可比' : '不可比'
}

export function nextActionLabel(value: string | null): string {
  if (!value) return NO_DATA
  const map: Record<string, string> = {
    continue: '继续当前计划',
    upgrade: '下周提高一级难度',
    switch_factor: '换个因素',
    pause: '先暂停',
  }
  return map[value] ?? value
}

export function conclusionLabel(value: LifestyleAttributionConclusion | null, fallback?: string | null): string {
  if (fallback) return fallback
  return value ? CONCLUSION_LABELS[value] : NO_DATA
}

/** 下一次「更小的任务」难度：最低 1 级；不读取完成率，避免把断签变成评价 */
export function smallerAbilityLevel(level: number | null): number {
  const current = level === null ? 1 : Math.min(3, Math.max(1, level))
  return Math.max(1, current - 1)
}

/** 打卡三态按钮顺序与反馈颜色无关；三态完全平级 */
export function checkinButtons(): Array<{ status: LifestyleCheckinStatus; label: string }> {
  return CHECKIN_STATUSES.map((status) => ({ status, label: CHECKIN_STATUS_LABELS[status] }))
}

/** 今日该任务的打卡（用于回显与更正） */
export function todayCheckin(
  checkins: CheckinView[],
  taskId: number,
  day: string,
): CheckinView | null {
  return checkins.find((row) => row.taskId === taskId && row.checkinDate === day) ?? null
}

/** 归因最近记录优先；服务端按 periodStart 升序，页面反转后取前 N 条 */
export function latestAttributions(rows: AttributionView[], limit = 5): AttributionView[] {
  return [...rows].sort((a, b) => {
    if (a.periodStart !== b.periodStart) return a.periodStart < b.periodStart ? 1 : -1
    return b.id - a.id
  }).slice(0, limit)
}

/** 归因执行段值 → 数字；非数字视为缺失 */
export function executionNumber(execution: Record<string, unknown> | null, key: string): number | null {
  if (!execution) return null
  const value = execution[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/** 指标对象 → 可展示的键值对；null 表示未记录 */
export function metricEntries(metrics: Record<string, unknown> | null): Array<{ key: string; label: string; value: string }> {
  if (!metrics) return []
  return Object.entries(metrics).map(([key, value]) => ({
    key,
    label: metricLabel(key),
    value: typeof value === 'number' ? String(value) : typeof value === 'string' ? value : JSON.stringify(value),
  }))
}

/** 提示未下发原因的中文短标签（不出现「失败」「一定」等词） */
export function tipReasonLabel(reason: string | null): string {
  if (!reason) return NO_DATA
  const map: Record<string, string> = {
    lifestyle_daily_cap: '今天已有生活方式提示',
    already_checked_in: '今天这件事已经记过',
    quiet_hours: '夜间免打扰时段',
    no_task: '本周没有可提示的微任务',
    no_due_task: '现在没有到时间的微任务',
    plan_paused: '计划已暂停',
    plan_completed: '本周计划已完成',
    plan_ended: '计划已结束',
    budget: '今日提醒额度已用完',
    cooldown: '同类提示刚出现过',
    merge: '今天已有同类提示',
    intensity: '当前提醒强度下不主动下发',
    missing: '缺少可判定数据',
    rejected: '这类提示已关闭',
  }
  return map[reason] ?? reason
}

