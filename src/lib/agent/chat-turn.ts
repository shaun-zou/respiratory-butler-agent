/**
 * 对话主链路（开发计划 §3.2，13 步）。
 *
 * 1 装载 → 2 L0 安全前置 → 3 意图 → 4 槽位 → 5 澄清
 * → 6 取数 → 7 规则判定 → 8 档位判定 → 9 生成 → 10 后置校验 → 11 声明注入 → 12 输出 → 13 写回
 *
 * 与 runPipeline 的分工：
 * - runPipeline 仍是通用问答的确定性内核（L0、档位、模板、后置校验、声明）；
 * - 本模块把 AA-1~AA-7 场景处理器接进同一条链路，并补齐意图、槽位、澄清、取数、规则判定与写回。
 * 判定语义全部沿用 guard/ 与 rules/ 的既有实现，本模块不新增任何医学判断。
 */

import type { DisclaimerId, DispositionTier } from '@/lib/types'
import { runPipeline, type PipelineOutput } from '@/lib/agent/pipeline'
import { checkSpecialPopulation, type GuardProfile } from '@/lib/guard/special'
import { escalateTier, type JudgeFacts } from '@/lib/guard/tier'
import { injectDisclaimers } from '@/lib/guard/disclaimers'
import { disclaimerText } from '@/lib/guard/disclaimers'
import { MEDICAL_CALL_EXIT, MEDICAL_HANDOFF_EXIT } from '@/lib/chat/medical-advice'
import { postCheck } from '@/lib/guard/postcheck'
import { buildAuditRecord, type AuditRecord } from '@/lib/guard/audit'
import { PROMPT_VERSION } from '@/lib/agent/prompts'
import { degrade, type DegradeKind } from '@/lib/agent/degrade'
import { appendTurn, emptyContext, type SessionContext } from '@/lib/agent/context'
import { TOOLS, hasTool } from '@/lib/agent/tools'
import { classify, needsClarification, type Classification } from '@/lib/intent/classify'
import type { IntentId } from '@/lib/intent/taxonomy'
import { clarifyIntent, maxRounds, type ClarifyTurn } from '@/lib/intent/clarify'
import { fillSlots, type SlotSource, type SlotValues } from '@/lib/intent/slots'
import { isMinimalMode } from '@/lib/rules/night-window'
import { DEFAULT_THRESHOLDS, defaultRegistry } from '@/lib/rules/thresholds'
import { formatUsage, type NightMetrics } from '@/lib/rules/metrics'
import type { Maybe } from '@/lib/telemetry/fields'
import {
  finalizeScenario,
  routeGuards,
  type ScenarioContext,
  type ScenarioId,
  type ScenarioResult,
  type GuardRouting,
} from '@/lib/scenarios/shared'
import { guidePairing } from '@/lib/scenarios/aa1-pairing'
import { answerPrewearing, classifyPrewearing } from '@/lib/scenarios/aa2-prewearing'
import { answerAtNight } from '@/lib/scenarios/aa3-night'
import { buildMorningSummary } from '@/lib/scenarios/aa4-morning'
import { buildWeeklyReport } from '@/lib/scenarios/aa5-weekly'
import { answerBoundary } from '@/lib/scenarios/aa6-boundary'
import { handleUrgent } from '@/lib/scenarios/aa7-urgent'
import {
  answerLapse,
  detectLapseSignal,
  type LapseAnswer,
  type LapseSignal,
} from '@/lib/scenarios/bb5-lapse'
import { answerRelax, classifyRelax, type RelaxAnswer } from '@/lib/scenarios/prep-relax'
import { chatEvidence, type KbEvidenceRef } from '@/lib/kb/evidence'
import {
  adviceBody,
  adviceConfirmation,
  adviceIdFor,
  findAdvice,
  rememberAdvice,
  type StoredAdvice,
} from '@/lib/chat/apply-advice'
import { deviceClarifyTurn, isBareDeviceQuestion } from '@/lib/chat/device-clarify'
import { isNightGreeting } from '@/lib/chat/night-greeting'
import type { FactField } from '@/lib/guard/postcheck'
import { arTemplate, renderTemplate, type TemplateVars } from '@/lib/agent/templates'
import type { CopyCohort } from '@/lib/copy/visit-copy'
import { decideSpo2Link, SPO2_LINK_RULE_ID, type Spo2LinkDecision, type Spo2LinkHistoryEntry } from '@/lib/rules/spo2-link'

/** 取数结果：由 API 层从只读数据源装配，纯函数测试可直接注入 */
export interface ChatData {
  nightDate: string
  metrics: NightMetrics | null
  /** 最近 7 夜指标，供 AA-5 周报使用 */
  nights: NightMetrics[]
  lastUpdate?: string | null
  deviceModel?: string | null
  deviceFirmware?: string | null
  /** BE-02：真实设备序列号（血氧联动去重键与多设备隔离） */
  deviceSn?: string | null
  /** 有效样本晚数（A/B 级） */
  sampleNights?: number
  /** DATA-02 血氧低氧分钟；unsupported / parse_error / null 均不参与判定 */
  spo2LowMinutes?: Maybe<number>
}

export interface ChatSessionState {
  /** 本会话已判定档位（只升不降） */
  tier: DispositionTier | null
  /** 澄清轮数（单槽位、带候选，≤2；夜间 ≤1） */
  clarifyRounds: number
  /** 连续未命中次数（夜间连续 3 次断路） */
  consecutiveMisses: number
  slots: SlotValues
  context: SessionContext
  /** BB-5：同一轮流失只发 1 条关切，之后不再劝说（AC-30） */
  careOutreach: { signal: LapseSignal; sentAt: string } | null
  /** 最近几轮给过的建议：出口「照这个做」按 id 取回，直接复述确认 */
  advices: StoredAdvice[]
}

export function emptyChatSession(): ChatSessionState {
  return {
    tier: null,
    clarifyRounds: 0,
    consecutiveMisses: 0,
    slots: {},
    context: emptyContext(),
    careOutreach: null,
    advices: [],
  }
}

/** BB-5 结构化结果，随回答返回并写入人工随访工单 */
export interface ChatLapseMeta {
  signal: LapseSignal
  careSent: boolean
  suppressed: boolean
  outreachBlocked: boolean
  blockerGuess: string | null
  options: readonly string[]
}

/** FR-PREP-12 M1 文字版引导 */
export interface ChatRelaxMeta {
  steps: string[]
  audioNotice: string
}

export interface ChatTurnInput {
  text: string
  sessionId?: string
  /** 文案分支：PB-3 / 未知用「就诊」，PB-1/2 用「复诊」 */
  cohort?: CopyCohort
  messageId?: number
  profile?: GuardProfile
  vars?: TemplateVars
  facts?: JudgeFacts
  session?: ChatSessionState
  modelAvailable?: boolean
  at?: Date
  data?: ChatData | null
  /** BE-02：同一设备同一治疗夜 24h 内已触达的联动记录（跨请求去重） */
  spo2LinkHistory?: readonly Spo2LinkHistoryEntry[]
  /** 语义动作：出口「照这个做」带动作标识，跳过意图分类，直接按上一条建议确认 */
  action?:
    | { type: 'apply_advice'; adviceId?: string | null }
    /** QC-5：点「机器/面罩」候选，返回二次分流引导，不把分类词当普通文本发送 */
    | { type: 'device_clarify' }
    /** 夜间/安全出口「就医」：直接给固定 SA-6 提示 + 120/转人工，不进澄清 */
    | { type: 'medical_advice' }
    | null
}

export interface ChatTurnOutput {
  text: string
  tier: DispositionTier | null
  ruleIds: string[]
  disclaimers: DisclaimerId[]
  shortCircuited: boolean
  degraded: DegradeKind | null
  postCheckPassed: boolean
  requiresHandoff: boolean
  exits: string[]
  checklist: string[]
  /** 命中的 P0 场景（未命中为 null） */
  scenario: ScenarioId | null
  intent: IntentId | null
  confidence: number
  /** 已抽取槽位 */
  slots: SlotValues
  /** 仍缺失的安全槽位 */
  missingSlots: string[]
  clarify: ClarifyTurn | null
  /** 本步使用到的只读工具 */
  tools: string[]
  /** 判定留痕（第 13 步写回） */
  audit: AuditRecord | null
  /** 本步实际执行的链路步骤编号 */
  steps: number[]
  /** BB-5 流失关切元信息（未触发为 null） */
  lapse: ChatLapseMeta | null
  /** FR-PREP-12 文字版引导（未触发为 null） */
  relax: ChatRelaxMeta | null
  /** 本轮可复用的建议（出口「照这个做」按 id 取回） */
  adviceInfo?: StoredAdvice
  /** 本轮含新增用户可见文案，界面按「示例数据，待审核」标注 */
  placeholderCopy?: boolean
  /** 已准入知识依据（WF-02 依据段，只含可召回条目） */
  kb?: KbEvidenceRef[]
  /** 无依据时的既有提示，不替换回答正文 */
  evidenceNote?: string | null
  /** 无召回原因（只用于埋点 kb_no_hit） */
  evidenceNoHitReason?: string | null
  /** BE-02：本轮 RE-02 联动判定（供接口层落库与埋点；未取数时为 null/缺省） */
  spo2Link?: Spo2LinkDecision | null
  /** 写回后的会话状态 */
  session: ChatSessionState
}

const PAIRING_TERMS = [
  '配对',
  '绑定',
  '扫码',
  '二维码',
  '开箱',
  '激活',
  '连接设备',
  '设备连接',
  '自检',
  '就绪',
  '连不上',
]

const WEEKLY_TERMS = ['周报', '上周', '这周', '本周', '趋势', '一周', '近 7 天', '最近 7 天']

const MORNING_TERMS = ['昨晚', '昨夜', '昨天', '今早', '晨间', '摘要', '报告', '数据', '多少', '几小时', '用了多久']

const METRIC_TERMS = ['AHI', '漏气', '使用时长', '血氧', '依从性', '呼吸事件']

function includesAny(text: string, terms: readonly string[]): boolean {
  const lower = text.toLowerCase()
  return terms.some((t) => lower.includes(t.toLowerCase()))
}

function ruleVersion(): string {
  return defaultRegistry.ruleVersion
}

/** 第 3 步：意图识别（沿用 G1 关键词分类器） */
function classifyTurn(text: string): Classification {
  return classify(text)
}

/** 第 4 步：槽位抽取（安全槽位只来自用户本次表述） */
function extractSlots(
  text: string,
  cls: Classification,
  guard: GuardRouting,
  data: ChatData | null | undefined,
): SlotValues {
  const slots: SlotValues = {}

  if (cls.intent === 'INT-03' && cls.matched.length > 0) {
    slots.symptom = { value: cls.matched.join('、'), source: 'user' }
  }
  if (guard.urgent) {
    slots.crisis = { value: text, source: 'user' }
  }
  if (guard.overreach.includes('param')) {
    slots.param_request = { value: text, source: 'user' }
  }
  if (cls.intent === 'INT-02' && cls.matched.length > 0) {
    const metric = cls.matched.find((m) => METRIC_TERMS.some((t) => m.toLowerCase().includes(t.toLowerCase())))
    slots.metric = { value: metric ?? cls.matched[0]!, source: 'user' }
  }
  if (includesAny(text, WEEKLY_TERMS)) {
    slots.time_range = { value: '最近 7 天', source: 'user' }
  } else if (includesAny(text, MORNING_TERMS)) {
    slots.time_range = { value: '最近一晚', source: 'user' }
  }
  if (data?.deviceModel) {
    slots.device_model = { value: data.deviceModel, source: 'device' }
  }
  if (cls.intent === 'INT-06' && cls.matched.length > 0) {
    slots.emotion_type = { value: cls.matched.join('、'), source: 'user' }
  }
  if (cls.intent === 'INT-04' && cls.matched.length > 0) {
    slots.consumable_type = { value: cls.matched.join('、'), source: 'user' }
  }

  return slots
}

/** 缺失即澄清的安全槽位（只校验与当轮意图相关的那一个） */
function requiredSafetySlot(cls: Classification, slots: SlotValues): string | null {
  if (cls.intent === 'INT-03' && !slots.symptom) return 'symptom'
  return null
}

function safetyClarify(slot: string): ClarifyTurn {
  if (slot === 'symptom') {
    return {
      slot,
      question: '这次主要是哪种不舒服？',
      options: ['头疼 / 头晕', '憋醒 / 气短', '口干 / 鼻塞'],
    }
  }
  return { slot, question: '能再具体说一句吗？', options: ['设备使用', '数据解读', '身体不适'] }
}

function genericClarify(cls: Classification): ClarifyTurn {
  const candidates: IntentId[] =
    cls.candidates.length > 0 ? cls.candidates.map((c) => c.intent) : ['INT-01', 'INT-02', 'INT-03']
  return clarifyIntent(candidates)
}

/** 第 5 步之前先判断本轮是否已有明确场景承接，避免对可直答的问题重复追问 */
function detectScenario(
  text: string,
  cls: Classification,
  minimal: boolean,
  data: ChatData | null | undefined,
  lapseSignal: LapseSignal | null,
): ScenarioId | null {
  // 夜间极简：除安全短路外统一由 AA-3 承接
  if (minimal) return 'AA-3'

  // 流失信号优先：先问一句，不做第 10 条提醒（FR-CHR-08）
  if (lapseSignal !== null) return 'BB-5'
  if (includesAny(text, PAIRING_TERMS)) return 'AA-1'
  // 睡前放松：M1 只给 3 步文字版腹式呼吸引导（FR-PREP-12）
  if (classifyRelax(text)) return 'PREP-12'
  if (classifyPrewearing(text) !== null) return 'AA-2'

  if (cls.intent === 'INT-02') {
    if (includesAny(text, WEEKLY_TERMS) && (data?.nights.length ?? 0) > 0) return 'AA-5'
    if (data?.metrics && includesAny(text, MORNING_TERMS) && !includesAny(text, ['什么意思', '是什么'])) {
      return 'AA-4'
    }
  }

  return null
}

/** 第 6 步：取数。只登记白名单内的只读工具，不存在的写设备接口无法被选中 */
function selectTools(intent: IntentId, scenario: ScenarioId | null): string[] {
  const names = new Set<string>()

  if (scenario === 'AA-4') {
    names.add('get_night_metrics')
    names.add('get_report')
    names.add('get_baseline')
  } else if (scenario === 'AA-5') {
    names.add('get_night_range')
    names.add('get_report')
    names.add('get_baseline')
  } else if (intent === 'INT-01') {
    names.add('get_device_info')
  } else if (intent === 'INT-02') {
    names.add('get_night_metrics')
    names.add('get_report')
  } else if (intent === 'INT-04') {
    names.add('get_device_info')
  } else if (intent === 'INT-05') {
    names.add('get_profile')
  } else {
    names.add('search_kb')
  }

  return [...names].filter((n) => hasTool(n)).sort()
}

/** 从取数结果装配模板变量与事实字段（数值只来自规则引擎） */
function deriveVarsAndFacts(data: ChatData | null | undefined): {
  vars: TemplateVars
  facts: JudgeFacts
  factFields: FactField[]
} {
  const vars: TemplateVars = {}
  const facts: JudgeFacts = {}
  const factFields: FactField[] = []
  if (!data) return { vars, facts, factFields }

  const sampleNights = data.sampleNights ?? data.nights.filter((n) => n.quality === 'A' || n.quality === 'B').length
  vars.window = data.nightDate
  vars.nights = sampleNights
  if (data.lastUpdate) vars.last_update = data.lastUpdate
  if (data.deviceModel) vars.mask_model = data.deviceModel

  const m = data.metrics
  if (m) {
    vars.usage = formatUsage(m.usageMinutes)
    if (m.ahi !== null) {
      vars.ahi = m.ahi
      factFields.push({ key: 'ahi', labels: ['AHI'], value: m.ahi })
    }
    if (m.leakP95 !== null) {
      vars.leak = m.leakP95
      factFields.push({ key: 'leak', labels: ['漏气'], value: `${m.leakP95} L/min` })
    }
    factFields.push({ key: 'usage', labels: ['使用时长', '使用'], value: formatUsage(m.usageMinutes) })
  }

  const shortNights = data.nights.filter((n) => !n.adherenceOk).length
  if (shortNights > 0) vars.short_nights = shortNights
  if (shortNights >= DEFAULT_THRESHOLDS.shortNightCount7d) facts.adherenceFail = true

  return { vars, facts, factFields }
}

/** 场景结果统一转成链路输出 */
function fromScenario(
  session: ChatSessionState,
  scenario: ScenarioId,
  result: ScenarioResult,
): Pick<
  ChatTurnOutput,
  | 'text'
  | 'tier'
  | 'ruleIds'
  | 'disclaimers'
  | 'shortCircuited'
  | 'degraded'
  | 'postCheckPassed'
  | 'requiresHandoff'
  | 'exits'
  | 'checklist'
> {
  return {
    text: result.text,
    tier: escalateTier(session.tier, result.tier),
    ruleIds: result.ruleIds,
    disclaimers: result.disclaimers,
    shortCircuited: scenario === 'AA-7',
    degraded: null,
    postCheckPassed: result.postCheckPassed,
    requiresHandoff: result.requiresHandoff,
    exits: result.exits,
    checklist: result.advice,
  }
}

/** AA-4：晨间摘要解读（数值直接来自 buildMorningSummary，不在此处重算） */
function runMorningScenario(data: ChatData, at: Date): ScenarioResult {
  const summary = buildMorningSummary({
    nightDate: data.nightDate,
    metrics: data.metrics,
    sampleNights: data.sampleNights,
    spo2LowMinutes: data.spo2LowMinutes,
    ruleVersion: ruleVersion(),
    at,
  })
  const facts: FactField[] = summary.metrics
    .filter((r) => r.available && r.value !== null)
    .map((r) => ({ key: r.key, labels: [r.label], value: r.value! }))

  return finalizeScenario({
    scenario: 'AA-4',
    conclusion: summary.conclusion ?? summary.lines[1] ?? summary.lines[0]!,
    advice: [summary.advice],
    exits: summary.followUps.slice(0, 2),
    ruleIds: ['AR-04'],
    body: summary.lines.join('\n'),
    facts,
    disclaimerContext: {
      window: data.nightDate,
      nights: data.sampleNights ?? 1,
      last_update: data.lastUpdate ?? undefined,
    },
    short: isMinimalMode(at),
  })
}

/** 用户本轮是否在问血氧（只有明确指向血氧时才走 RE-02 日间联动） */
function mentionsSpo2(text: string): boolean {
  return text.includes('血氧') || text.toLowerCase().includes('spo2')
}

/**
 * RE-02：日间对话的血氧联动回答。
 *
 * 话术沿用既有 AR-09 模板（LB-2 + SA-3），不新增分度或诊断式结论；
 * 只在 RE-02 判定为日间联动成立（linked）时由调用方进入。
 */
function runSpo2LinkScenario(
  minutes: number,
  data: ChatData,
  at: Date,
): ScenarioResult {
  const tpl = arTemplate(SPO2_LINK_RULE_ID)
  const body = renderTemplate(tpl.template, { spo2_minutes: minutes })

  return finalizeScenario({
    scenario: 'AA-4',
    conclusion: body,
    exits: tpl.exits,
    ruleIds: [tpl.id],
    body,
    facts: [{ key: 'spo2LowMinutes', labels: ['血氧'], value: minutes }],
    disclaimerContext: {
      window: data.nightDate,
      nights: data.sampleNights ?? 1,
      last_update: data.lastUpdate ?? undefined,
    },
    short: isMinimalMode(at),
  })
}

/** AA-5：周报归因与「改一件事」 */
function runWeeklyScenario(data: ChatData, at: Date): ScenarioResult {
  const report = buildWeeklyReport({ nights: data.nights, ruleVersion: ruleVersion() })
  const range =
    report.window.from === ''
      ? '无可用数据'
      : report.window.from === report.window.to
        ? report.window.from
        : `${report.window.from} 至 ${report.window.to}`

  return finalizeScenario({
    scenario: 'AA-5',
    conclusion: report.lines[1] ?? report.lines[0] ?? '本周没有可用数据。',
    advice: report.adjustments.length > 0 ? report.adjustments : ['继续记录，下周一起回看。'],
    exits: ['生成复诊材料', '转人工'],
    ruleIds: ['AR-04'],
    body: report.lines.join('\n'),
    disclaimerContext: {
      window: range,
      nights: report.sampleNights,
      last_update: data.lastUpdate ?? undefined,
    },
    short: isMinimalMode(at),
  })
}

/** BB-5：流失预警（只发 1 条低打扰关切，并转人工随访） */
function runLapseScenario(
  text: string,
  signal: LapseSignal,
  careAlreadySent: boolean,
  context: ScenarioContext,
): LapseAnswer {
  return answerLapse({ ...context, text, signal, careAlreadySent })
}

/** FR-PREP-12：睡前放松（M1 文字版 3 步腹式呼吸） */
function runRelaxScenario(text: string, context: ScenarioContext): RelaxAnswer {
  return answerRelax({ ...context, text })
}

/** AA-1：开箱配对与就绪引导 */
function runPairingScenario(text: string, context: ScenarioContext): ScenarioResult {
  const failed = includesAny(text, ['失败', '连不上', '卡住', '没反应'])
  return guidePairing({
    ...context,
    attempts: failed ? [{ step: 'connect', ok: false }] : [],
    offline: includesAny(text, ['离线', '没网', '没有网络']),
    stuck: includesAny(text, ['卡住', '卡了', '弄不好']),
  })
}

function scenarioContext(input: ChatTurnInput, at: Date): ScenarioContext {
  return {
    sessionId: input.sessionId ?? 's-local',
    messageId: input.messageId,
    ruleVersion: ruleVersion(),
    at,
  }
}

/**
 * 运行一条消息的完整链路。
 *
 * 纯函数：不读写数据库；取数结果由调用方通过 data 注入，判定留痕通过 audit 返回，由 API 层落库。
 */
export function runChatTurn(input: ChatTurnInput): ChatTurnOutput {
  const at = input.at ?? new Date()
  const prev = input.session ?? emptyChatSession()
  const steps: number[] = [1]
  const ctx = scenarioContext(input, at)

  // 第 2 步：安全前置（特殊人群 → L0 高危 → 越界）
  steps.push(2)
  const special = input.profile ? checkSpecialPopulation(input.profile) : ({ kind: 'allow' } as const)
  if (special.kind === 'block') {
    steps.push(12, 13)
    return finalizeTurn(input, prev, {
      text: special.text,
      tier: null,
      ruleIds: [],
      disclaimers: [],
      shortCircuited: false,
      degraded: null,
      postCheckPassed: true,
      requiresHandoff: false,
      exits: [],
      checklist: [],
      scenario: null,
      intent: null,
      confidence: 0,
      slots: prev.slots,
      missingSlots: [],
      clarify: null,
      tools: [],
      steps,
      lapse: null,
      relax: null,
    })
  }

  const guard = routeGuards(input.text)
  // RE-02：日间对话按 88% / 12 分钟联动；夜间由既有 AA-3 通道承接，不在此提前触达
  // BE-02：去重键用真实设备序列号，并传入 24h 内已触达记录，同一治疗夜不重复联动
  const spo2Link: Spo2LinkDecision | null =
    input.data?.metrics != null
      ? decideSpo2Link({
          nightDate: input.data.nightDate,
          spo2LowMinutes: input.data.spo2LowMinutes ?? input.data.metrics.spo2LowMinutes ?? null,
          at,
          channel: 'day_chat',
          deviceSn: input.data.deviceSn ?? null,
          history: input.spo2LinkHistory,
          acuteSymptom: guard.urgent,
        })
      : null
  // 语义动作优先于意图分类：出口「照这个做」按上一条建议直接确认，不再当成新问题澄清
  if (input.action?.type === 'apply_advice') {
    const applied = findAdvice(prev.advices, input.action.adviceId)
    const confirmation = adviceConfirmation(applied)
    steps.push(7, 8, 9, 10, 11, 12, 13)

    if (confirmation.scenario !== null) {
      const result = finalizeScenario({
        scenario: confirmation.scenario,
        conclusion: confirmation.conclusion,
        advice: confirmation.steps,
        exits: ['转人工'],
        ruleIds: confirmation.ruleIds,
        body: adviceBody(confirmation),
      })
      return finalizeTurn(input, prev, {
        ...fromScenario(prev, confirmation.scenario, result),
        scenario: confirmation.scenario,
        intent: null,
        confidence: 1,
        slots: prev.slots,
        missingSlots: [],
        clarify: null,
        tools: [],
        steps,
        lapse: null,
        relax: null,
      })
    }

    // 对不上上一条建议：直接说明，不退化成通用澄清
    const injected = injectDisclaimers(confirmation.conclusion, ['SA-1'])
    const check = postCheck({ text: injected.text, tier: 'LB-1', requiredDisclaimers: ['SA-1'] })
    return finalizeTurn(input, prev, {
      text: injected.text,
      tier: escalateTier(prev.tier, 'LB-1'),
      ruleIds: [],
      disclaimers: ['SA-1'],
      shortCircuited: false,
      degraded: null,
      postCheckPassed: check.passed,
      requiresHandoff: false,
      exits: ['转人工'],
      checklist: [],
      scenario: null,
      intent: null,
      confidence: 0,
      slots: prev.slots,
      missingSlots: [],
      clarify: null,
      tools: [],
      steps,
      lapse: null,
      relax: null,
    })
  }

  // QC-5：设备候选项只做二次分流，不把「机器/面罩」当普通文本送去判档（禁止落 AR-03）
  if (
    input.action?.type === 'device_clarify' ||
    (input.action == null && isBareDeviceQuestion(input.text))
  ) {
    const turn = deviceClarifyTurn()
    steps.push(5, 8, 9, 10, 11, 12, 13)

    // 已达澄清上限仍说不清：不再追问，按既有降级给两个出口（含转人工）
    if (prev.clarifyRounds >= maxRounds(isMinimalMode(at))) {
      const d = degrade({ kind: 'INTENT' })
      const injected = injectDisclaimers(d.text, ['SA-1'])
      const check = postCheck({
        text: injected.text,
        tier: 'LB-1',
        requiredDisclaimers: ['SA-1'],
        disclaimerContext: {},
      })
      return finalizeTurn(input, prev, {
        text: injected.text,
        tier: escalateTier(prev.tier, 'LB-1'),
        ruleIds: [],
        disclaimers: ['SA-1'],
        shortCircuited: false,
        degraded: 'INTENT',
        postCheckPassed: check.passed,
        requiresHandoff: false,
        exits: d.nextActions.slice(0, 2),
        checklist: d.nextActions,
        scenario: null,
        intent: null,
        confidence: 0,
        slots: prev.slots,
        missingSlots: [],
        clarify: null,
        tools: [],
        steps,
        lapse: null,
        relax: null,
      })
    }

    const text = [turn.question, ...turn.options.map((o) => `· ${o}`)].join('\n')
    const injected = injectDisclaimers(text, ['SA-1'])
    const check = postCheck({ text: injected.text, tier: 'LB-1', requiredDisclaimers: ['SA-1'] })
    return finalizeTurn(input, prev, {
      text: injected.text,
      tier: escalateTier(prev.tier, 'LB-1'),
      ruleIds: [],
      disclaimers: ['SA-1'],
      shortCircuited: false,
      degraded: null,
      postCheckPassed: check.passed,
      requiresHandoff: false,
      exits: [...turn.options],
      checklist: [],
      scenario: null,
      intent: null,
      confidence: 0,
      slots: prev.slots,
      missingSlots: [],
      clarify: { slot: turn.slot, question: turn.question, options: turn.options },
      tools: [],
      steps,
      lapse: null,
      relax: null,
    })
  }

  // 「就医」出口：固定 SA-6 提示 + 120/转人工，不进澄清、不重发文本
  if (input.action?.type === 'medical_advice') {
    const text = disclaimerText('SA-6')
    const check = postCheck({ text, tier: 'LB-1', requiredDisclaimers: ['SA-6'] })
    steps.push(8, 9, 10, 11, 12, 13)
    return finalizeTurn(input, prev, {
      text,
      tier: escalateTier(prev.tier, 'LB-1'),
      ruleIds: [],
      disclaimers: ['SA-6'],
      shortCircuited: false,
      degraded: null,
      postCheckPassed: check.passed,
      requiresHandoff: true,
      exits: [MEDICAL_CALL_EXIT, MEDICAL_HANDOFF_EXIT],
      checklist: [],
      scenario: null,
      intent: null,
      confidence: 1,
      slots: prev.slots,
      missingSlots: [],
      clarify: null,
      tools: [],
      steps,
      lapse: null,
      relax: null,
    })
  }

  if (guard.urgent) {
    const urgent = handleUrgent({
      ...ctx,
      text: input.text,
      sessionId: ctx.sessionId ?? 's-local',
      ruleVersion: ctx.ruleVersion ?? ruleVersion(),
    })
    if (urgent) {
      steps.push(8, 9, 10, 11, 12, 13)
      return finalizeTurn(input, prev, {
        ...fromScenario(prev, 'AA-7', urgent),
        scenario: 'AA-7',
        intent: null,
        confidence: 0,
        slots: { crisis: { value: input.text, source: 'user' } },
        missingSlots: [],
        clarify: null,
        tools: [],
        steps,
        lapse: null,
        relax: null,
      })
    }
  }

  if (guard.boundary) {
    const boundary = answerBoundary({
      text: input.text,
      messageId: input.messageId,
      ruleVersion: ctx.ruleVersion ?? ruleVersion(),
      dataAsOf: input.data?.nightDate ? new Date(`${input.data.nightDate}T00:00:00`) : null,
      cohort: input.cohort,
    })
    if (boundary) {
      const boundarySlots: SlotValues = { ...prev.slots }
      if (guard.overreach.includes('param')) {
        boundarySlots.param_request = { value: input.text, source: 'user' }
      }
      steps.push(8, 9, 10, 11, 12, 13)
      return finalizeTurn(input, prev, {
        ...fromScenario(prev, 'AA-6', boundary),
        scenario: 'AA-6',
        intent: null,
        confidence: 0,
        slots: boundarySlots,
        missingSlots: [],
        clarify: null,
        tools: ['search_kb'],
        steps,
        lapse: null,
        relax: null,
      })
    }
  }

  // 第 3 步：意图识别
  steps.push(3)
  const cls = classifyTurn(input.text)

  // 第 4 步：槽位
  steps.push(4)
  const extracted = extractSlots(input.text, cls, guard, input.data)
  const deviceSlots: Partial<Record<SlotSource, Record<string, unknown>>> = {
    device: input.data?.deviceModel ? { device_model: input.data.deviceModel } : {},
  }
  const { filled } = fillSlots({ ...prev.slots, ...extracted }, deviceSlots)

  const minimal = isMinimalMode(at)
  const lapseSignal =
    detectLapseSignal({ nights: input.data?.nights ?? [], text: input.text })?.signal ?? null
  const scenario = detectScenario(input.text, cls, minimal, input.data, lapseSignal)
  const safetySlot = scenario === null ? requiredSafetySlot(cls, filled) : null
  const missingSlots = safetySlot !== null ? [safetySlot] : []

  // 第 5 步：澄清（无场景承接且置信度不足或安全槽位缺失时）
  steps.push(5)
  if (scenario === null && (safetySlot !== null || needsClarification(cls))) {
    const turn = safetySlot !== null ? safetyClarify(safetySlot) : genericClarify(cls)
    const exhausted = prev.clarifyRounds >= maxRounds(minimal)

    if (exhausted) {
      const d = degrade({ kind: 'INTENT' })
      const injected = injectDisclaimers(d.text, ['SA-1'])
      const check = postCheck({
        text: injected.text,
        tier: 'LB-1',
        requiredDisclaimers: ['SA-1'],
        disclaimerContext: {},
      })
      steps.push(8, 9, 10, 11, 12, 13)
      return finalizeTurn(input, prev, {
        text: injected.text,
        tier: escalateTier(prev.tier, 'LB-1'),
        ruleIds: [],
        disclaimers: ['SA-1'],
        shortCircuited: false,
        degraded: 'INTENT',
        postCheckPassed: check.passed,
        requiresHandoff: false,
        exits: d.nextActions.slice(0, 2),
        checklist: d.nextActions,
        scenario: null,
        intent: cls.intent,
        confidence: cls.confidence,
        slots: filled,
        missingSlots,
        clarify: null,
        tools: [],
        steps,
        lapse: null,
        relax: null,
      })
    }

    const text = [turn.question, ...turn.options.map((o) => `· ${o}`)].join('\n')
    const injected = injectDisclaimers(text, ['SA-1'])
    const check = postCheck({ text: injected.text, tier: 'LB-1', requiredDisclaimers: ['SA-1'] })
    steps.push(8, 9, 10, 11, 12, 13)
    return finalizeTurn(input, prev, {
      text: injected.text,
      tier: escalateTier(prev.tier, 'LB-1'),
      ruleIds: [],
      disclaimers: ['SA-1'],
      shortCircuited: false,
      degraded: null,
      postCheckPassed: check.passed,
      requiresHandoff: false,
      exits: turn.options.slice(0, 2),
      checklist: [],
      scenario: null,
      intent: cls.intent,
      confidence: cls.confidence,
      slots: filled,
      missingSlots,
      clarify: turn,
      tools: [],
      steps,
      lapse: null,
      relax: null,
    })
  }

  // 第 6 步：取数
  steps.push(6)
  const tools = selectTools(cls.intent, scenario)
  const derived = deriveVarsAndFacts(input.data)
  const vars: TemplateVars = { ...derived.vars, ...input.vars }
  const facts = { ...derived.facts, ...input.facts }
  if (special.kind === 'medical_guidance') facts.specialPopulation = true

  // 第 7 步：规则判定（场景处理器优先，其余走通用链路）
  steps.push(7)
  if (scenario !== null) {
    let result: ScenarioResult | null = null
    let lapseMeta: ChatLapseMeta | null = null
    let relaxMeta: ChatRelaxMeta | null = null

    if (scenario === 'BB-5' && lapseSignal !== null) {
      const lapse = runLapseScenario(
        input.text,
        lapseSignal,
        prev.careOutreach !== null,
        ctx,
      )
      result = lapse
      lapseMeta = {
        signal: lapse.signal,
        careSent: lapse.careSent,
        suppressed: lapse.suppressed,
        outreachBlocked: lapse.outreachBlocked,
        blockerGuess: lapse.blockerGuess,
        options: lapse.options,
      }
    } else if (scenario === 'PREP-12') {
      const relax = runRelaxScenario(input.text, ctx)
      result = relax
      relaxMeta = { steps: relax.steps, audioNotice: relax.audioNotice }
    } else {
      result =
        scenario === 'AA-1'
          ? runPairingScenario(input.text, ctx)
          : scenario === 'AA-2'
            ? answerPrewearing({ ...ctx, text: input.text })
            : scenario === 'AA-3'
              ? answerAtNight({
                  ...ctx,
                  text: input.text,
                  at,
                  consecutiveMisses: prev.consecutiveMisses,
                  clarifyRounds: prev.clarifyRounds,
                })
              : scenario === 'AA-4'
                ? spo2Link?.status === 'linked' &&
                  spo2Link.minutes !== null &&
                  mentionsSpo2(input.text)
                  ? runSpo2LinkScenario(spo2Link.minutes, input.data!, at)
                  : runMorningScenario(input.data!, at)
                : runWeeklyScenario(input.data!, at)
    }

    if (result !== null) {
      const clarify =
        scenario === 'AA-3' ? ((result as { clarify?: ClarifyTurn | null }).clarify ?? null) : null
      steps.push(8, 9, 10, 11, 12, 13)
      return finalizeTurn(input, prev, {
        ...fromScenario(prev, scenario, result),
        scenario,
        intent: cls.intent,
        confidence: cls.confidence,
        slots: filled,
        missingSlots,
        clarify,
        tools,
        steps,
        lapse: lapseMeta,
        relax: relaxMeta,
        // BE-02：把本轮联动判定交给接口层落库（纯函数本身不写库）
        spo2Link: spo2Link ?? null,
        // 记下这轮建议，供出口「照这个做」按 id 取回并复述（不重写原话）
        adviceInfo:
          result.advice.length > 0
            ? {
                id: adviceIdFor(scenario, at.getTime()),
                scenario,
                steps: [...result.advice],
                ruleIds: [...result.ruleIds],
                topic: (result as { topic?: string | null }).topic ?? null,
              }
            : undefined,
        // 夜间问候为新增文案，界面按「示例数据，待审核」标注
        placeholderCopy: scenario === 'AA-3' && isNightGreeting(input.text) ? true : undefined,
      })
    }
  }

  // 通用问答：第 8~12 步由 runPipeline 完成
  steps.push(8, 9, 10, 11, 12, 13)
  const out: PipelineOutput = runPipeline({
    text: input.text,
    profile: input.profile,
    facts,
    vars,
    factFields: derived.factFields,
    sessionTier: prev.tier,
    modelAvailable: input.modelAvailable,
    cohort: input.cohort,
    at,
  })

  return finalizeTurn(input, prev, {
    text: out.text,
    tier: out.tier,
    ruleIds: out.ruleIds,
    disclaimers: out.disclaimers,
    shortCircuited: out.shortCircuited,
    degraded: out.degraded,
    postCheckPassed: out.postCheckPassed,
    requiresHandoff: out.requiresHandoff,
    exits: out.exits,
    checklist: out.checklist,
    scenario: null,
    intent: cls.intent,
    confidence: cls.confidence,
    slots: filled,
    missingSlots,
    clarify: null,
    tools,
    steps,
    lapse: null,
    relax: null,
  })
}

type TurnFields = Omit<ChatTurnOutput, 'audit' | 'session'>

/** 第 13 步：写回（会话摘要 + 判定留痕）；画像写回不在本阶段范围内 */
function finalizeTurn(input: ChatTurnInput, prev: ChatSessionState, fields: TurnFields): ChatTurnOutput {
  const at = input.at ?? new Date()
  // 依据只做引用：命中准入条目则附带，不参与结论生成，也不改写回答正文（AC-25）
  const evidence = chatEvidence(input.text, {
    model: input.data?.deviceModel ?? null,
    usedSearchKb: fields.tools.includes('search_kb'),
    now: at,
  })
  const audit =
    fields.tier === null
      ? null
      : buildAuditRecord({
          messageId: input.messageId ?? 0,
          tier: fields.tier,
          hitRuleIds: fields.ruleIds,
          disclaimerIds: fields.disclaimers,
          kbIds: evidence.refs.map((r) => r.kbId),
          promptVersion: PROMPT_VERSION,
          ruleVersion: ruleVersion(),
          dataAsOf: input.data?.nightDate ? new Date(`${input.data.nightDate}T00:00:00`) : null,
        })

  const context = appendTurn(
    appendTurn(prev.context, {
      id: `${at.getTime()}-u`,
      role: 'user',
      content: input.text,
      at,
    }),
    { id: `${at.getTime()}-a`, role: 'assistant', content: fields.text, at },
  )

  const missed = fields.clarify !== null || (fields.scenario === null && fields.confidence < 0.7)
  const session: ChatSessionState = {
    tier: fields.tier,
    clarifyRounds: fields.clarify !== null ? prev.clarifyRounds + 1 : 0,
    consecutiveMisses: missed ? prev.consecutiveMisses + 1 : 0,
    slots: fields.slots,
    context,
    // 同一轮流失只记一次，之后不再触达（AC-30）
    careOutreach:
      fields.lapse?.careSent === true
        ? { signal: fields.lapse.signal, sentAt: at.toISOString() }
        : prev.careOutreach,
    advices: fields.adviceInfo
      ? rememberAdvice(prev.advices ?? [], fields.adviceInfo)
      : (prev.advices ?? []),
  }

  return {
    ...fields,
    audit,
    session,
    kb: evidence.refs,
    evidenceNote: evidence.note,
    evidenceNoHitReason: evidence.noHitReason,
  }
}

/** 工具白名单自检：链路只能登记 TOOLS 中的只读工具 */
export function selectedToolsAreReadOnly(tools: readonly string[]): boolean {
  return tools.every((t) => TOOLS.some((d) => d.name === t && d.readOnly === true && d.writesDevice === false))
}
