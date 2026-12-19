/**
 * BB-5 流失预警与人工衔接（FR-CHR-08，AC-30）。
 *
 * 触发：连续 3 晚未使用 / 周达标率跌破个人基线 50% / 用户表达「不想戴了」「想退机」。
 * 硬约束：
 * - 只发 1 条低打扰关切，并给三个具体卡点选项（漏气 / 憋闷 / 入睡难）；
 * - 同时生成人工随访工单（草稿待用户确认，AC-29），工单内含依从性曲线、卡点猜测、
 *   既有干预记录与建议动作；
 * - AI 不发起第二轮劝说；用户明确拒绝沟通后只做工单内部流转，不再触达。
 */

import type { NightMetrics } from '@/lib/rules/metrics'
import { computeCompliance } from '@/lib/rules/metrics'
import { DEFAULT_THRESHOLDS, type Thresholds } from '@/lib/rules/thresholds'
import { finalizeScenario, type ScenarioContext, type ScenarioResult } from '@/lib/scenarios/shared'

export type LapseSignal = 'no_use_3n' | 'adherence_drop_50' | 'user_declines'

/** 无设备用户不参与流失扫描：没戴过设备不等于流失（PB-3 / EX-01） */
export type LapseScanSkipReason = 'no_bound_device' | 'pb3_no_device'

/**
 * 流失扫描前置门：无绑定设备或 PB-3 无设备关注者直接跳过。
 * 只影响是否发起扫描，不改 detectLapseSignal 的判定语义。
 */
export function lapseScanSkipReason(input: {
  cohort?: string | null
  deviceBound?: boolean
}): LapseScanSkipReason | null {
  if (input.cohort === 'PB-3') return 'pb3_no_device'
  if (input.deviceBound === false) return 'no_bound_device'
  return null
}

export const LAPSE_TICKET_TOPIC = 'lapse_followup'

/** 连续未使用晚数阈值（FR-CHR-08） */
export const LAPSE_UNUSED_NIGHTS = 3

/** 周达标率相对个人基线的跌破比例（FR-CHR-08：跌破基线 50%） */
export const LAPSE_ADHERENCE_DROP = 0.5

/** 一条低打扰关切（只有这一条，不做二次劝说） */
export const LAPSE_CARE_TEXT = '最近戴得少了些，是哪里不太舒服？'

/** 三个具体卡点选项（FR-CHR-08 / AC-30） */
export const LAPSE_CARE_OPTIONS = ['漏气', '憋闷', '入睡难'] as const

/** 同一轮流失里已被关切过：只说一句收口，不再劝说 */
export const LAPSE_SECOND_ROUND_TEXT = '这次已经记下来了，也转给人工同事了，不再重复提醒你。'

/** 用户明确拒绝沟通：只保留工单内部流转，不触达 */
export const LAPSE_DECLINE_TEXT = '明白，不再打扰。你的情况已经记录，人工同事会按服务流程跟你联系。'

/**
 * 同一会话的触达决策（AC-30）。
 *
 * 只要有过流失随访单（含已取消/已关闭/已失效），就不再发第二条关切、不再新建；
 * 演示预览例外：可重复看卡片，但始终复用同一张 demo 单。
 */
export function lapseOutreachState(input: { hasTicket: boolean; demo: boolean }): {
  care: boolean
  suppressed: boolean
  reuse: boolean
} {
  return {
    care: input.demo || !input.hasTicket,
    suppressed: !input.demo && input.hasTicket,
    reuse: input.hasTicket,
  }
}

const DECLINE_RE = /不想戴|不想用|想退机|退机|戴不下去|坚持不下去|坚持不了|不想坚持/
const CONTACT_DECLINE_RE = /别联系我|不要联系我|别烦我|不想沟通|不要打扰|别再发/

export function isContactDecline(text: string): boolean {
  return DECLINE_RE.test(text) && CONTACT_DECLINE_RE.test(text)
}

/**
 * 流失信号识别（仅规则，不交给模型）。
 *
 * 判定顺序：用户表达 → 连续未使用 → 周达标率跌破个人基线 50%。
 */
export function detectLapseSignal(input: {
  nights: NightMetrics[]
  text?: string
  baselineRatio?: number
  thresholds?: Thresholds
}): { signal: LapseSignal; detail: string } | null {
  const text = input.text ?? ''
  if (DECLINE_RE.test(text)) {
    return { signal: 'user_declines', detail: '用户表达不想继续佩戴或想退机' }
  }

  const th = input.thresholds ?? DEFAULT_THRESHOLDS
  const sorted = [...input.nights].sort((a, b) => b.nightDate.localeCompare(a.nightDate))
  let unused = 0
  for (const n of sorted) {
    if (n.usageMinutes > 0) break
    unused += 1
  }
  if (unused >= LAPSE_UNUSED_NIGHTS) {
    return { signal: 'no_use_3n', detail: `最近连续 ${unused} 晚未使用` }
  }

  const usable = sorted.filter((n) => n.quality === 'A' || n.quality === 'B')
  if (usable.length > 0) {
    const compliance = computeCompliance(
      usable.map((n) => ({ adherenceOk: n.adherenceOk, quality: n.quality })),
      th.adherenceMinRatio,
    )
    const baseline = input.baselineRatio ?? th.adherenceMinRatio
    if (baseline > 0 && compliance.ratio <= baseline * (1 - LAPSE_ADHERENCE_DROP)) {
      return {
        signal: 'adherence_drop_50',
        detail: `周达标率 ${Math.round(compliance.ratio * 100)}%，跌破个人基线 ${Math.round(baseline * 100)}% 的一半`,
      }
    }
  }

  return null
}

/** 卡点猜测：只做选项归类，不形成结论 */
export function guessBlocker(text: string): string | null {
  const lower = text.toLowerCase()
  if (/漏气|漏风|跑气/.test(lower)) return '漏气'
  if (/憋闷|憋气|闷得慌|透不过气/.test(lower)) return '憋闷'
  if (/睡不着|入睡难|躺下就|越躺越清醒/.test(lower)) return '入睡难'
  if (DECLINE_RE.test(text)) return null
  return null
}

export interface LapseAnswer extends ScenarioResult {
  signal: LapseSignal
  /** 本轮是否真的发出了那条低打扰关切 */
  careSent: boolean
  options: readonly string[]
  blockerGuess: string | null
  /** 本轮被抑制（已关切过或用户拒绝沟通） */
  suppressed: boolean
  /** 用户拒绝沟通：只保留工单内部流转 */
  outreachBlocked: boolean
}

export interface LapseInput extends ScenarioContext {
  text: string
  signal: LapseSignal
  /** 同一轮流失已发过关切 */
  careAlreadySent?: boolean
}

/**
 * 流失关切作答。
 *
 * 首轮：1 条低打扰关切 + 三个选项，并转人工生成随访工单；
 * 次轮：只收口，不劝说；用户拒绝沟通：只记录，不触达。
 */
export function answerLapse(input: LapseInput): LapseAnswer {
  const declined = isContactDecline(input.text)
  const suppressed = declined || input.careAlreadySent === true
  const blocker = guessBlocker(input.text)

  const body = declined
    ? LAPSE_DECLINE_TEXT
    : suppressed
      ? LAPSE_SECOND_ROUND_TEXT
      : [LAPSE_CARE_TEXT, ...LAPSE_CARE_OPTIONS.map((o) => `· ${o}`)].join('\n')

  const result = finalizeScenario({
    scenario: 'BB-5',
    conclusion: declined ? LAPSE_DECLINE_TEXT : suppressed ? LAPSE_SECOND_ROUND_TEXT : LAPSE_CARE_TEXT,
    advice: suppressed ? [] : [...LAPSE_CARE_OPTIONS],
    exits: [],
    ruleIds: ['AR-07'],
    body,
  })

  return {
    ...result,
    requiresHandoff: true,
    signal: input.signal,
    careSent: !suppressed,
    options: LAPSE_CARE_OPTIONS,
    blockerGuess: blocker,
    suppressed,
    outreachBlocked: declined,
  }
}

export interface LapseTicketMeta {
  topic: string
  trigger: 'rule'
  priority: 'high'
  recommendedAction: string
  userExpectation: string
  aiActions: string[]
}

/** 人工随访工单的固定元数据（工单由 Agent 预填，用户确认后才提交） */
export function lapseTicketMeta(input: { careSent: boolean; outreachBlocked: boolean }): LapseTicketMeta {
  return {
    topic: LAPSE_TICKET_TOPIC,
    trigger: 'rule',
    priority: 'high',
    recommendedAction: '人工随访：先了解具体卡点，再与用户确认面罩或服务方案；不在对话内二次劝说',
    userExpectation: '希望有人了解我为什么戴不下去',
    aiActions: input.outreachBlocked
      ? ['用户明确拒绝沟通，未再触达', '已保留工单供内部流转']
      : input.careSent
        ? ['已发送 1 条低打扰关切', '未发起二次劝说']
        : ['本轮未重复触达', '已保留工单供内部流转'],
  }
}
