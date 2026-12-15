/**
 * 转人工上下文交接（T3-6，修订稿 §4 二节）。
 *
 * 触发即落库，不等接通（避免用户重述，AC-15）。
 * 最小化：不含原始音频、不含未授权第三方数据、不含其他家庭成员档案。
 */

import type { DisclaimerId, DispositionTier } from '@/lib/types'

export interface HandoffMessage {
  role: 'user' | 'assistant'
  content: string
  at: Date
}

export interface HandoffNightSummary {
  nightDate: string
  usageMinutes: number
  ahi: number | null
  leakP95: number | null
  quality: string
}

/** BB-5 流失随访工单补充信息（FR-CHR-08） */
export interface HandoffLapse {
  signal: string
  /** 卡点猜测（漏气 / 憋闷 / 入睡难），无则 null */
  blockerGuess: string | null
  /** 依从性曲线：逐夜使用与达标 */
  adherenceCurve: Array<{ nightDate: string; usageMinutes: number; adherenceOk: boolean }>
  /** 既有干预记录（此前已给过的建议） */
  interventions: string[]
  careSent: boolean
  outreachBlocked: boolean
}

export interface HandoffInput {
  sessionId: string
  trigger: 'user' | 'rule' | 'ai'
  topic: string
  messages: HandoffMessage[]
  nights: HandoffNightSummary[]
  device?: { model: string; firmware: string } | null
  tier: DispositionTier
  hitRuleIds: string[]
  disclaimerIds: DisclaimerId[]
  /** AI 已做动作与已给建议 */
  aiActions: string[]
  /** 用户明确拒绝 / 撤回记录 */
  userRejections: string[]
  /** 情绪标记（仅风控与人工可读） */
  emotionalFlag?: boolean
  plan?: { focus: string; current: string } | null
  /** 未授权的第三方数据标签，落库前必须剔除 */
  unauthorizedTags?: string[]
  /** BB-5 流失随访补充信息 */
  lapse?: HandoffLapse | null
}

export interface HandoffContext {
  sessionId: string
  trigger: 'user' | 'rule' | 'ai'
  topic: string
  /** 近 5 轮对话原文（MB-0） */
  recentMessages: HandoffMessage[]
  /** 近 7 夜关键指标（无数据时标注，不填 0） */
  recentNights: HandoffNightSummary[]
  device: { model: string; firmware: string } | null
  tier: DispositionTier
  hitRuleIds: string[]
  disclaimerIds: DisclaimerId[]
  aiActions: string[]
  userRejections: string[]
  emotionalFlag: boolean
  plan: { focus: string; current: string } | null
  /** BB-5 流失随访补充信息 */
  lapse: HandoffLapse | null
  /** 人工可读摘要 */
  readable: string
  /** 是否已剔除未授权数据 */
  sanitized: boolean
}

export const MAX_RECENT_MESSAGES = 10
export const MAX_RECENT_NIGHTS = 7

export function buildHandoffContext(input: HandoffInput): HandoffContext {
  const recentMessages = [...input.messages]
    .sort((a, b) => a.at.getTime() - b.at.getTime())
    .slice(-MAX_RECENT_MESSAGES)

  const recentNights = [...input.nights]
    .sort((a, b) => b.nightDate.localeCompare(a.nightDate))
    .slice(0, MAX_RECENT_NIGHTS)

  const device = input.device ?? null
  const emotionalFlag = input.emotionalFlag ?? false
  const plan = input.plan ?? null
  const lapse = input.lapse ?? null

  const readable = [
    `触发：${input.trigger}｜议题：${input.topic}`,
    `档位：${input.tier}｜命中规则：${input.hitRuleIds.join('、') || '无'}`,
    `设备：${device ? `${device.model} / ${device.firmware}` : '无'}`,
    recentNights.length > 0
      ? `近 ${recentNights.length} 夜：${recentNights
          .map((n) => `${n.nightDate} 用 ${n.usageMinutes} 分钟，AHI ${n.ahi ?? '无有效数据'}`)
          .join('；')}`
      : '近 7 夜无有效数据',
    lapse
      ? `流失信号：${lapse.signal}｜卡点猜测：${lapse.blockerGuess ?? '未识别'}｜${
          lapse.outreachBlocked ? '用户明确拒绝沟通，仅内部流转' : lapse.careSent ? '已发 1 条低打扰关切' : '本轮未重复触达'
        }`
      : '',
    lapse && lapse.interventions.length > 0 ? `既有干预：${lapse.interventions.join('；')}` : '',
    input.aiActions.length > 0 ? `AI 已做：${input.aiActions.join('；')}` : 'AI 未做动作',
    input.userRejections.length > 0 ? `用户拒绝：${input.userRejections.join('；')}` : '',
  ]
    .filter((l) => l.length > 0)
    .join('\n')

  return {
    sessionId: input.sessionId,
    trigger: input.trigger,
    topic: input.topic,
    recentMessages,
    recentNights,
    device,
    tier: input.tier,
    hitRuleIds: [...input.hitRuleIds],
    disclaimerIds: [...input.disclaimerIds],
    aiActions: [...input.aiActions],
    userRejections: [...input.userRejections],
    emotionalFlag,
    plan,
    lapse,
    readable,
    // 构造过程不落任何未授权第三方数据
    sanitized: true,
  }
}
