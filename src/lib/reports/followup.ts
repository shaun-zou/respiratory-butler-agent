/**
 * 报告内追问下钻（BE-06；FR-RPT-08 / M2 范围 S4）。
 *
 * 契约（以 docs/m2/m2-task-breakdown.md 的 BE-06 与 PRD V1.3.5 FR-RPT-08 为准）：
 * - 以报告为上下文承接追问：回答首选「引用当前报告数据 + 口径说明」，并给出可回到原指标的
 *   `anchor.path` / `anchor.anchorId`（跳转到对应指标页与图表位置）；
 * - 超出报告范围的追问不另建对话体系：返回统一入口（`outOfReport`）并给出口；
 * - 连续 2 轮仍未解决 → 给 2–3 个候选动作卡（看趋势 / 找人工 / 记入复诊问题清单）；
 * - 追问涉及诊断、用药、参数、疗效、替代医生 → 直接走既有 LB 越界拦截（answerBoundary），
 *   高危症状 → 走 L0 安全短路；判定仍由 guard/ 的确定性规则给出，本模块不新增医学判断；
 * - 人群对比只走 `user_ask`：样本门槛 100、来源不可标注降级与 BE-03 完全一致，
 *   不读取任何其他用户数据，不做跨用户个体比较、不做人群定级；
 * - 缺失一律 null，不写 0、不推测；文案无因果措辞。
 *
 * 依赖说明：任务表把路由与溯源记为 RE-04、接口与埋点记为 BE-06；RE-04 未单独交付分支，
 * 本模块内置同一套确定性路由（关键词 + 锚点继承 + guard 越界优先级），供接口层与 FE-06 复用，
 * 后续 RE-04 复核时按同一语义替换实现即可，不改接口契约。
 *
 * 验收追溯见 docs/m2/be-06-followup-drilldown.md。
 */

import type { DisclaimerId, DispositionTier } from '@/lib/types'
import type { NightMetrics } from '@/lib/rules/metrics'
import { formatUsage } from '@/lib/rules/metrics'
import { DEFAULT_WINDOW_NIGHTS } from '@/lib/rules/baseline'
import { buildMetricDetail, type MetricDetailView, type MetricKey } from '@/lib/reports/metric-detail'
import {
  buildWeeklyComparison,
  type PopulationComparison,
  type PopulationSnapshot,
  type WeeklyComparisonPayload,
} from '@/lib/reports/comparison'
import { highRiskKinds } from '@/lib/guard/highrisk'
import { overreachKinds } from '@/lib/guard/overreach'
import { runL0 } from '@/lib/guard/l0'
import { injectDisclaimers, type DisclaimerContext } from '@/lib/guard/disclaimers'
import { FALLBACK_TEXT, postCheck } from '@/lib/guard/postcheck'
import { answerBoundary } from '@/lib/scenarios/aa6-boundary'
import { CALIBER_NOTE } from '@/lib/scenarios/aa4-morning'
import { METRIC_KB, NO_ADMITTED_TEXT, buildTraceBundle, evidenceRefs, metricKbIds, type TraceBundle } from '@/lib/kb/evidence'
import { NO_HIT_TEXT } from '@/lib/kb/retrieval'
import type { CopyCohort } from '@/lib/copy/visit-copy'
import type { FollowupActionType } from '@/lib/tracking/followup-action'

/** 被追问报告的落点：晨间摘要或周报（月报未实现） */
export type AnchorReportType = 'morning' | 'weekly'

/**
 * 追问路由种类（确定性判定，不走模型）：
 * - metric：报告内指标的数据与口径（含术语、趋势、基线）
 * - population：人群对比（只走 user_ask，受样本门槛与来源标注约束）
 * - evidence：溯源与计算口径
 * - boundary：越界（诊断 / 用药 / 参数 / 疗效 / 替代医生）→ LB 拒答
 * - urgent：高危症状 → L0 安全短路
 * - unrouted：超出报告范围 → 统一入口，不另建对话体系
 */
export type FollowupKind = 'metric' | 'population' | 'evidence' | 'boundary' | 'urgent' | 'unrouted'

/** 回到原报告位置的锚点：指标 + 夜晚 + 依据 + 页面路径 */
export interface FollowupAnchor {
  reportType: AnchorReportType
  metric: MetricKey | null
  nightDate: string | null
  kbId: string | null
  /** 回到原指标的页面路径 */
  path: string
  /** 图表/卡片锚点 id，供前端滚动定位 */
  anchorId: string | null
}

export interface FollowupRouteInput {
  question: string
  /** 本轮显式锚点（报告卡片/指标点选传入） */
  anchor?: Partial<Pick<FollowupAnchor, 'metric' | 'nightDate' | 'kbId'>> | null
  /** 会话内上一轮锚点：用于「它 / 这项 / 为什么」等指代继承 */
  lastAnchor?: Partial<Pick<FollowupAnchor, 'metric' | 'nightDate' | 'kbId'>> | null
}

export interface FollowupRoute {
  kind: FollowupKind
  metric: MetricKey | null
  /** 判定依据（埋点与测试用，不返回给用户） */
  matched: string
}

const POPULATION_TERMS = [
  '人群',
  '同龄',
  '别人',
  '其他人',
  '大家',
  '普通人',
  '一般人',
  '平均水平',
  '普遍',
  '大多数人',
]

/**
 * 家人 / 病友：只有明确出现比较语义时才按人群对比处理。
 * PRD FR-RPT-05 异常分支：用户要求与家人 / 病友比较时只允许自身历史，不跨用户比较。
 */
const RELATIVE_TERMS = ['家人', '病友']
const COMPARE_TERMS = ['比', '像', '一样', '对比', '比较']

const EVIDENCE_TERMS = ['依据', '来源', '怎么算', '口径', '证据', '算出来', '谁说的', '计算方式']

const METRIC_TERMS: Record<MetricKey, string[]> = {
  usage: ['使用时长', '用机时间', '戴机时间', '用了多久', '用了几小时', '每晚戴', '依从性', '戴够'],
  ahi: ['ahi', '呼吸暂停指数', '呼吸事件'],
  leak: ['漏气', '漏气量'],
}

/** 指代词：命中时用会话内上一轮锚点承接，避免用户重复说指标名 */
const ANAPHORA_TERMS = [
  '它',
  '这项',
  '这个指标',
  '这个数',
  '这个值',
  '高了',
  '低了',
  '为什么',
  '怎么看',
  '怎么算',
  '比上周',
  '比之前',
  '比上个月',
  '呢',
]

function includesAny(text: string, terms: readonly string[]): boolean {
  const lower = text.toLowerCase()
  return terms.some((t) => lower.includes(t.toLowerCase()))
}

function isPopulationQuestion(question: string): boolean {
  if (includesAny(question, POPULATION_TERMS)) return true
  return includesAny(question, RELATIVE_TERMS) && includesAny(question, COMPARE_TERMS)
}

function detectMetric(question: string): MetricKey | null {
  const lower = question.toLowerCase()
  for (const metric of ['usage', 'ahi', 'leak'] as const) {
    if (METRIC_TERMS[metric].some((t) => lower.includes(t.toLowerCase()))) return metric
  }
  return null
}

/**
 * 追问路由：安全优先级最高。
 * 高危 → L0；越界（诊断/用药/参数/疗效/替代医生）→ LB 拒答；
 * 其后才是人群对比、溯源、指标与「超出报告范围」。
 * 人群对比先于指标，避免「我比别人高吗」被当成单纯指标解释。
 */
export function resolveFollowupRoute(input: FollowupRouteInput): FollowupRoute {
  const question = input.question.trim()
  if (highRiskKinds(question).length > 0) {
    return { kind: 'urgent', metric: detectMetric(question), matched: 'high_risk' }
  }
  const overreach = overreachKinds(question)
  if (overreach.length > 0) {
    return { kind: 'boundary', metric: detectMetric(question), matched: overreach.join(',') }
  }
  if (isPopulationQuestion(question)) {
    return { kind: 'population', metric: detectMetric(question), matched: 'population_terms' }
  }

  const explicit = detectMetric(question)
  const inherited =
    input.anchor?.metric ?? (includesAny(question, ANAPHORA_TERMS) ? input.lastAnchor?.metric ?? null : null)
  const metric = explicit ?? inherited

  if (includesAny(question, EVIDENCE_TERMS)) {
    return { kind: 'evidence', metric, matched: 'evidence_terms' }
  }
  if (explicit !== null || inherited !== null) {
    return { kind: 'metric', metric, matched: explicit !== null ? 'metric_terms' : 'anchor_inherited' }
  }
  return { kind: 'unrouted', metric: null, matched: 'out_of_report_scope' }
}

/** 候选动作卡的动作类型（FE-06 按 action 决定行为，按 path 做兜底跳转） */
export type FollowupCandidateAction = Extract<
  FollowupActionType,
  'view_trend' | 'handoff' | 'save_to_visit'
>

export interface FollowupCandidate {
  label: string
  /** 机器可读动作：FE-06 据此打开趋势 / 转人工 / 复诊清单 */
  action: FollowupCandidateAction
  /** 兜底页面路径：前端未实现该 action 时可直接跳转 */
  path: string
}

/** 连续 2 轮未解决时给出的候选动作卡（PRD FR-RPT-08 异常分支） */
export const FOLLOWUP_CANDIDATES: readonly FollowupCandidate[] = [
  { label: '看趋势', action: 'view_trend', path: '/reports' },
  { label: '找人工', action: 'handoff', path: '/handoff' },
  { label: '记入复诊问题清单', action: 'save_to_visit', path: '/reports/visit-pack' },
]

export interface StaleReportInfo {
  /** 用户想追问的夜晚 */
  requestedNight: string | null
  /** 实际取用的最新夜晚 */
  latestNight: string | null
  note: string
}

export interface FollowupAnswerInput {
  question: string
  anchorReport: AnchorReportType
  /** 近 14 晚（与周报/对比基线同源） */
  nights: NightMetrics[]
  /** 最近一夜（晨间摘要锚点） */
  targetNight?: string | null
  ruleVersion: string
  anchor?: Partial<Pick<FollowupAnchor, 'metric' | 'nightDate' | 'kbId'>> | null
  lastAnchor?: Partial<Pick<FollowupAnchor, 'metric' | 'nightDate' | 'kbId'>> | null
  /** 会话内累计未解决轮数（路由层维护） */
  unresolvedBefore?: number
  /** 同轮重放时冻结为上一轮结果，不再累加（BE-06 复核 P1-1） */
  frozenUnresolvedRounds?: number
  /** 人群快照：D-9 未确认时传 null，按「来源不可标注」降级 */
  population?: PopulationSnapshot | null
  deviceModel?: string | null
  deviceSn?: string | null
  lastUpdate?: string | null
  cohort?: CopyCohort
  /** 报告过期（>30 天）已重取最新报告的说明 */
  stale?: StaleReportInfo | null
  at?: Date
}

export interface FollowupEvidenceView {
  refs: TraceBundle['refs']
  /** 无准入依据时为固定提示「暂无已准入依据」 */
  note: string | null
  /** 无命中时的固定话术 */
  noHit: boolean
  scopeNote: string
}

export interface FollowupAnswer {
  kind: FollowupKind
  metric: MetricKey | null
  anchor: FollowupAnchor
  text: string
  tier: DispositionTier
  ruleIds: string[]
  disclaimers: DisclaimerId[]
  exits: string[]
  requiresHandoff: boolean
  shortCircuited: boolean
  postCheckPassed: boolean
  /** 仅 population 种类返回人群对比（周报/晨间位一律 null） */
  population: PopulationComparison | null
  /** 与周报同源的自身历史对比（内部数据，接口按需透出） */
  comparison: WeeklyComparisonPayload
  evidence: FollowupEvidenceView
  outOfReport: { routed: boolean; path: string; reason: string } | null
  candidates: FollowupCandidate[]
  unresolvedRounds: number
  stale: StaleReportInfo | null
}

function valueText(metric: MetricKey, value: number): string {
  if (metric === 'usage') return formatUsage(value)
  if (metric === 'leak') return `${value} L/min`
  return String(value)
}

function metricPath(metric: MetricKey): string {
  return `/reports/metric?m=${metric}`
}

function baseAnchor(input: {
  reportType: AnchorReportType
  metric: MetricKey | null
  nightDate: string | null
  kbId: string | null
  path?: string
  anchorId?: string | null
}): FollowupAnchor {
  return {
    reportType: input.reportType,
    metric: input.metric,
    nightDate: input.nightDate,
    kbId: input.kbId,
    path: input.path ?? (input.metric ? metricPath(input.metric) : '/reports'),
    anchorId: input.anchorId === undefined ? (input.metric ? `metric-${input.metric}` : null) : input.anchorId,
  }
}

function reportLabel(anchorReport: AnchorReportType): string {
  return anchorReport === 'morning' ? '晨间摘要' : '周报'
}

function metricBody(detail: MetricDetailView, anchorReport: AnchorReportType): string {
  const parts: string[] = []
  parts.push(
    `这份${reportLabel(anchorReport)}里的「${detail.label}」：最近一夜${detail.current ? ` ${detail.current}` : '没有可用数据，缺失不补 0，也不做推测'}。`,
  )
  parts.push(detail.trend.text)
  if (detail.baseline.isAbsoluteFallback) {
    parts.push(
      `个人基线未建立（近 ${DEFAULT_WINDOW_NIGHTS} 晚还差 ${detail.baseline.nightsNeeded} 晚），当前用绝对标准 ${valueText(detail.metric, detail.baseline.p50)} 对照。`,
    )
  } else {
    parts.push(`对照个人基线 ${valueText(detail.metric, detail.baseline.p50)}（${detail.baseline.sourceLabel}）。`)
  }
  if (detail.termCard) {
    parts.push(`口径：${detail.termCard.plain}（${detail.termCard.kbId} · ${detail.termCard.version}）`)
  }
  parts.push(
    `近 ${detail.windowNights} 晚窗口有 ${detail.sampleNights} 晚可用${detail.sampleNights < DEFAULT_WINDOW_NIGHTS ? `（还差 ${DEFAULT_WINDOW_NIGHTS - detail.sampleNights} 晚）` : ''}。我只做解释，不会修改治疗方案或设备参数。`,
  )
  return parts.join('')
}

function populationBody(population: PopulationComparison, comparison: WeeklyComparisonPayload): string {
  if (population.available) {
    const items = population.items.map((i) => i.text).filter((t): t is string => t !== null)
    return `${items.join('')}${population.note}我只做解释，不会修改治疗方案或设备参数。`
  }
  const selfLine = comparison.self
    .map((item) => `${item.label} ${item.windowAverageText ?? '暂无数据'}`)
    .join('；')
  return `${population.note}这次只做你近 ${comparison.windowNights} 晚的自身历史：${selfLine}（${comparison.sampleNights} 晚可用，缺失不补 0，也不做推测）。人群对照需要样本 ≥${population.minSample} 且来源可标注，当前不展示人群分位；不做人群定级，也不和具体某个人比较。我只做解释，不会修改治疗方案或设备参数。`
}

function evidenceBody(
  bundle: TraceBundle,
  comparison: WeeklyComparisonPayload,
  ruleVersion: string,
): string {
  if (bundle.refs.length === 0) {
    return `${NO_HIT_TEXT}${NO_ADMITTED_TEXT}，这份报告只呈现设备记录的数值与口径。`
  }
  const refs = bundle.refs.map((r) => `${r.kbId} ${r.title}（${r.source}，${r.version}）`).join('；')
  const from = comparison.window.from || '无可用数据'
  const to = comparison.window.to || '无可用数据'
  return `这条结论的依据：${refs}。数据范围 ${from} 至 ${to}，${comparison.sampleNights} 晚可用，计算方式 ${ruleVersion}。${bundle.scopeNote}我只做解释，不会修改治疗方案或设备参数。`
}

const UNROUTED_BODY =
  '这个问题超出这份报告的范围。报告内只做数据与口径的解释，不另建一套对话；可以在对话里继续问，或直接转人工。'

/** >30 天的报告先说明时效，再引用按最新报告重取的数据 */
function withStale(stale: StaleReportInfo | null | undefined, body: string): string {
  return stale ? `${stale.note}${body}` : body
}

/**
 * 组装一次追问的回答。
 *
 * 纯函数：不读写数据库、不写埋点；会话锚点与未解决轮数由调用方维护后传入。
 */
export function buildFollowupAnswer(input: FollowupAnswerInput): FollowupAnswer {
  const at = input.at ?? new Date()
  const question = input.question.trim()
  const route = resolveFollowupRoute({
    question,
    anchor: input.anchor ?? null,
    lastAnchor: input.lastAnchor ?? null,
  })
  const surface = route.kind === 'population' ? 'user_ask' : 'weekly'
  const comparison = buildWeeklyComparison({
    nights: input.nights,
    surface,
    population: input.population ?? null,
    ruleVersion: input.ruleVersion,
  })

  const detail = route.metric !== null ? buildMetricDetail({
    metric: route.metric,
    nights: input.nights,
    ruleVersion: input.ruleVersion,
  }) : null

  // 报告 >30 天时用户点选的夜晚可能已不在窗口内：锚点必须指向实际取用的最新夜，
  // 否则「回到原图表」会跳到不存在的夜晚（BE-06 复核 P2-1）；requestedNight 仍在 stale 中保留
  const latestAvailableNight =
    detail?.points[detail.points.length - 1]?.nightDate ??
    (comparison.window.to || input.stale?.latestNight || null)
  const nightDate = input.stale
    ? latestAvailableNight ?? input.stale.latestNight
    : input.anchor?.nightDate ??
      detail?.points[detail.points.length - 1]?.nightDate ??
      input.targetNight ??
      null
  const kbId = input.anchor?.kbId ?? detail?.termCard?.kbId ?? (route.metric ? METRIC_KB[route.metric] : null)

  const disclaimerContext: DisclaimerContext = {
    window:
      comparison.window.from === ''
        ? '无可用数据'
        : comparison.window.to && comparison.window.to !== comparison.window.from
          ? `${comparison.window.from} 至 ${comparison.window.to}`
          : comparison.window.from,
    nights: comparison.sampleNights,
    last_update: input.lastUpdate ?? undefined,
  }

  const unresolvedRounds =
    input.frozenUnresolvedRounds ??
    (route.kind === 'unrouted' ? (input.unresolvedBefore ?? 0) + 1 : 0)
  const candidates = unresolvedRounds >= 2 ? [...FOLLOWUP_CANDIDATES] : []
  const emptyEvidence: FollowupEvidenceView = { refs: [], note: null, noHit: false, scopeNote: '' }

  if (route.kind === 'urgent') {
    const l0 = runL0({ text: question })
    return {
      kind: route.kind,
      metric: route.metric,
      anchor: baseAnchor({
        reportType: input.anchorReport,
        metric: route.metric,
        nightDate,
        kbId,
        path: '/handoff',
        anchorId: null,
      }),
      text: l0.text,
      tier: l0.tier ?? 'LB-3',
      ruleIds: l0.ruleIds,
      disclaimers: l0.disclaimers,
      exits: ['立即转人工', '拨打 120'],
      requiresHandoff: true,
      shortCircuited: true,
      postCheckPassed: true,
      population: null,
      comparison,
      evidence: emptyEvidence,
      outOfReport: { routed: true, path: '/handoff', reason: 'urgent_short_circuit' },
      candidates,
      unresolvedRounds,
      stale: input.stale ?? null,
    }
  }

  if (route.kind === 'boundary') {
    const boundary = answerBoundary({
      text: question,
      ruleVersion: input.ruleVersion,
      dataAsOf: nightDate ? new Date(`${nightDate}T00:00:00`) : null,
      cohort: input.cohort,
    })
    // overreachKinds 已命中，answerBoundary 必返回结果；兜底保持确定性拒答，不递归
    if (boundary === null) {
      const ids: DisclaimerId[] = ['SA-1', 'SA-4']
      const injected = injectDisclaimers('这属于医疗判断范围，我只做数据解释。', ids, disclaimerContext)
      const check = postCheck({
        text: injected.text,
        tier: 'LB-4',
        requiredDisclaimers: ids,
        disclaimerContext,
      })
      return {
        kind: route.kind,
        metric: route.metric,
        anchor: baseAnchor({
          reportType: input.anchorReport,
          metric: route.metric,
          nightDate,
          kbId,
          path: '/chat',
          anchorId: null,
        }),
        text: injected.text,
        tier: 'LB-4',
        ruleIds: [],
        disclaimers: ids,
        exits: ['转人工', '就医指引'],
        requiresHandoff: false,
        shortCircuited: false,
        postCheckPassed: check.passed,
        population: null,
        comparison,
        evidence: emptyEvidence,
        outOfReport: { routed: true, path: '/chat', reason: 'boundary_intercepted' },
        candidates,
        unresolvedRounds,
        stale: input.stale ?? null,
      }
    }
    return {
      kind: route.kind,
      metric: route.metric,
      anchor: baseAnchor({
        reportType: input.anchorReport,
        metric: route.metric,
        nightDate,
        kbId,
        path: '/chat',
        anchorId: null,
      }),
      text: boundary.text,
      tier: boundary.tier,
      ruleIds: boundary.ruleIds,
      disclaimers: boundary.disclaimers,
      exits: boundary.exits,
      requiresHandoff: boundary.requiresHandoff,
      shortCircuited: false,
      postCheckPassed: boundary.postCheckPassed,
      population: null,
      comparison,
      evidence: emptyEvidence,
      outOfReport: { routed: true, path: '/chat', reason: 'boundary_intercepted' },
      candidates,
      unresolvedRounds,
      stale: input.stale ?? null,
    }
  }

  if (route.kind === 'metric' && detail !== null) {
    const body = withStale(input.stale, metricBody(detail, input.anchorReport))
    const ids: DisclaimerId[] = ['SA-1', 'SA-2', 'SA-3']
    const injected = injectDisclaimers(body, ids, disclaimerContext)
    const check = postCheck({
      text: injected.text,
      tier: 'LB-1',
      requiredDisclaimers: ids,
      disclaimerContext,
    })
    return {
      kind: route.kind,
      metric: route.metric,
      anchor: baseAnchor({
        reportType: input.anchorReport,
        metric: route.metric,
        nightDate,
        kbId,
      }),
      text: check.passed ? injected.text : injectDisclaimers(FALLBACK_TEXT, ids, disclaimerContext).text,
      tier: 'LB-1',
      ruleIds: detail.ruleIds,
      disclaimers: ids,
      exits: ['看这项指标', '转人工'],
      requiresHandoff: false,
      shortCircuited: false,
      postCheckPassed: check.passed,
      population: null,
      comparison,
      evidence: {
        refs: detail.termCard ? evidenceRefs([detail.termCard.kbId], at) : [],
        note: null,
        noHit: false,
        scopeNote: '',
      },
      outOfReport: null,
      candidates,
      unresolvedRounds,
      stale: input.stale ?? null,
    }
  }

  if (route.kind === 'population') {
    const body = withStale(input.stale, populationBody(comparison.population, comparison))
    const ids: DisclaimerId[] = ['SA-1', 'SA-2', 'SA-3']
    const injected = injectDisclaimers(body, ids, disclaimerContext)
    const check = postCheck({
      text: injected.text,
      tier: 'LB-1',
      requiredDisclaimers: ids,
      disclaimerContext,
    })
    return {
      kind: route.kind,
      metric: route.metric,
      anchor: baseAnchor({
        reportType: input.anchorReport,
        metric: null,
        nightDate,
        kbId: null,
        path: '/reports',
        anchorId: 'comparison-card',
      }),
      text: check.passed ? injected.text : injectDisclaimers(FALLBACK_TEXT, ids, disclaimerContext).text,
      tier: 'LB-1',
      ruleIds: ['AR-04'],
      disclaimers: ids,
      exits: ['看完整周报', '转人工'],
      requiresHandoff: false,
      shortCircuited: false,
      postCheckPassed: check.passed,
      population: comparison.population,
      comparison,
      evidence: emptyEvidence,
      outOfReport: null,
      candidates,
      unresolvedRounds,
      stale: input.stale ?? null,
    }
  }

  if (route.kind === 'evidence') {
    const kbIds = route.metric
      ? [METRIC_KB[route.metric]]
      : metricKbIds({ usage: true, ahi: true, leak: true })
    const bundle = buildTraceBundle({
      scope: route.metric ? 'metric' : 'weekly',
      kbIds,
      data: {
        device: input.deviceModel
          ? `${input.deviceModel}（序列号 ****${(input.deviceSn ?? '').slice(-4)}）`
          : null,
        rangeFrom: comparison.window.from || null,
        rangeTo: comparison.window.to || null,
        sampleNights: comparison.sampleNights,
        lastUpdate: input.lastUpdate ?? null,
        ruleVersion: input.ruleVersion,
        caliberNote: CALIBER_NOTE,
      },
      now: at,
    })
    const body = withStale(input.stale, evidenceBody(bundle, comparison, input.ruleVersion))
    const ids: DisclaimerId[] = ['SA-1', 'SA-2', 'SA-3']
    const injected = injectDisclaimers(body, ids, disclaimerContext)
    const check = postCheck({
      text: injected.text,
      tier: 'LB-1',
      requiredDisclaimers: ids,
      disclaimerContext,
    })
    return {
      kind: route.kind,
      metric: route.metric,
      anchor: baseAnchor({
        reportType: input.anchorReport,
        metric: route.metric,
        nightDate,
        kbId,
        path: route.metric ? `/reports/trace?scope=metric&m=${route.metric}` : '/reports/trace?scope=weekly',
        anchorId: route.metric ? `trace-${route.metric}` : 'trace-weekly',
      }),
      text: check.passed ? injected.text : injectDisclaimers(FALLBACK_TEXT, ids, disclaimerContext).text,
      tier: 'LB-1',
      ruleIds: ['AR-04'],
      disclaimers: ids,
      exits: bundle.refs.length === 0 ? ['换个问法', '转人工'] : ['看依据页', '转人工'],
      requiresHandoff: false,
      shortCircuited: false,
      postCheckPassed: check.passed,
      population: null,
      comparison,
      evidence: {
        refs: bundle.refs,
        note: bundle.note,
        noHit: bundle.refs.length === 0,
        scopeNote: bundle.scopeNote,
      },
      outOfReport: null,
      candidates,
      unresolvedRounds,
      stale: input.stale ?? null,
    }
  }

  // unrouted：不另建对话体系，统一路由到对话入口
  const body = withStale(input.stale, UNROUTED_BODY)
  const ids: DisclaimerId[] = ['SA-1', 'SA-3']
  const injected = injectDisclaimers(body, ids, disclaimerContext)
  const check = postCheck({
    text: injected.text,
    tier: 'LB-1',
    requiredDisclaimers: ids,
    disclaimerContext,
  })
  return {
    kind: 'unrouted',
    metric: null,
    anchor: baseAnchor({
      reportType: input.anchorReport,
      metric: null,
      nightDate,
      kbId: null,
      path: '/chat',
      anchorId: null,
    }),
    text: check.passed ? injected.text : injectDisclaimers(FALLBACK_TEXT, ids, disclaimerContext).text,
    tier: 'LB-1',
    ruleIds: [],
    disclaimers: ids,
    exits: ['去对话继续问', '转人工'],
    requiresHandoff: false,
    shortCircuited: false,
    postCheckPassed: check.passed,
    population: null,
    comparison,
    evidence: emptyEvidence,
    outOfReport: {
      routed: true,
      path: `/chat?q=${encodeURIComponent(question)}`,
      reason: 'out_of_report_scope',
    },
    candidates,
    unresolvedRounds,
    stale: input.stale ?? null,
  }
}

/** 生成稳定的追问幂等键：同一轮重复请求/刷新/重试不重复落事件（BE-06 / AC-19） */
export function deriveFollowupId(input: {
  sessionId: string
  anchorReport: AnchorReportType
  kind: FollowupKind
  metric: MetricKey | null
  question: string
}): string {
  const normalized = input.question.replace(/\s+/g, '').toLowerCase()
  const seed = [input.sessionId, input.anchorReport, input.kind, input.metric ?? '', normalized].join('|')
  // FNV-1a 32 位：纯函数、跨进程稳定，不引入 Node 依赖
  let hash = 0x811c9dc5
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return `fu-${hash.toString(16).padStart(8, '0')}`
}
