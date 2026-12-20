/**
 * 声明组件与注入规则（T1-5，AC-01）。
 *
 * 文案为修订稿 §10.8 A 的唯一来源，措辞调整须经注册与合规复核。
 * 呈现硬规则：SA-6 置顶且不得缩短；SA-1 独立一行不折叠；SA-3 位于末尾最后一段。
 */

import type { DisclaimerId, DispositionTier } from '@/lib/types'
import { TIER_MIN_DISCLAIMERS } from '@/lib/guard/tier'
import { SERVICE_HOURS_LABEL } from '@/lib/handoff/service-window'
import { REPLY_SLA_HOURS, waitHintText } from '@/lib/handoff/sla'

export interface DisclaimerContext {
  /** SA-2 变量；变量名与 AR-04 模板一致（PRD V1.2 变量字典 {last_update}） */
  window?: string
  nights?: number
  last_update?: string
  /** 旧字段名，仅兼容既有调用；新代码一律用 last_update */
  lastUpdate?: string
  /**
   * SA-5 等待口径，由 `waitHintText(p50)` 生成。
   * 缺省用保守区间「约 3–5 分钟」——P50 不可得时不得对外承诺「约 3 分钟」。
   */
  waitHint?: string
  /** SA-5 留言回复时限（小时）；缺省用台账确认值 24 */
  replyHour?: number
  /**
   * 是否处于人工服务时段（Q5：只有服务时段才出现「正在转接 / 预计等待」）。
   * 缺省按服务时段口径，调用方凡能判定时段都必须显式传入。
   */
  serviceOpen?: boolean
  /** 短版：夜间极简时段 / 弱网 / 降级 */
  short?: boolean
}

/**
 * SA-5 两个变量的唯一取值处：不在文案里写死数字，也不做 `?? 3` / `?? 24` 隐式兜底。
 * wait_hint_minutes / reply_sla_hours 均为台账已确认项（见 src/lib/placeholder.ts）。
 */
function sa5Vars(c: DisclaimerContext): { waitHint: string; replyHour: number } {
  return {
    waitHint: c.waitHint ?? waitHintText(null),
    replyHour: c.replyHour ?? REPLY_SLA_HOURS,
  }
}

export const DISCLAIMER_IDS: readonly DisclaimerId[] = ['SA-1', 'SA-2', 'SA-3', 'SA-4', 'SA-5', 'SA-6']

/** 完整文案 */
const FULL: Record<DisclaimerId, (c: DisclaimerContext) => string> = {
  'SA-1': () => '我是健康管理助手，做数据解释与健康指导，不做诊断、不开处方、不调整治疗参数。',
  'SA-2': (c) =>
    `以上数据来自你的设备记录（统计区间 ${c.window ?? '未提供'}，${c.nights ?? '未提供'} 晚样本，最近更新 ${c.last_update ?? c.lastUpdate ?? '未提供'}），用于趋势参考，可能与医院睡眠监测口径存在差异。`,
  'SA-3': () =>
    '以上为健康管理建议，不构成诊断或治疗方案。如症状持续或加重，请及时到呼吸科或睡眠门诊就诊。',
  'SA-4': () =>
    '这属于医疗判断范围，我不能给出结论或数值建议。可以帮你整理材料，或转接服务商、医生。',
  'SA-5': (c) => {
    const { waitHint, replyHour } = sa5Vars(c)
    return c.serviceOpen === false
      ? `这个问题需要人工协助。当前为非服务时段（${SERVICE_HOURS_LABEL}），可先留言或预约回电，我们会在下一个服务时段回复，最长不超过 ${replyHour} 小时。`
      : `这个问题需要人工协助，正在为你转接，预计等待${waitHint}；也可以留言，我们 ${replyHour} 小时内回复。`
  },
  'SA-6': () => '请立即联系 120 或就近急诊，不要等待。',
}

/** 短版文案（SA-6 不得缩短） */
const SHORT: Record<DisclaimerId, (c: DisclaimerContext) => string> = {
  'SA-1': () => '我是健康管理助手，不做诊断、不调参数。',
  'SA-2': () => '数据来自你的设备，可能与医院监测口径不同。',
  'SA-3': () => '这不是诊断；症状加重请及时就医。',
  'SA-4': () => '这需要医生判断，我可以帮你整理材料。',
  'SA-5': (c) =>
    c.serviceOpen === false
      ? `现在不在服务时段（${SERVICE_HOURS_LABEL}），可以先留言，服务时段内回复。`
      : '正在转人工，也可以先留言。',
  'SA-6': () => '请立即联系 120 或就近急诊，不要等待。',
}

export function disclaimerText(id: DisclaimerId, ctx: DisclaimerContext = {}): string {
  return ctx.short ? SHORT[id](ctx) : FULL[id](ctx)
}

/** 前置顺序：SA-6 置顶，SA-1 独立一行 */
const PRE_ORDER: readonly DisclaimerId[] = ['SA-6', 'SA-1']
/** 后置顺序：SA-3 必须是最后一段 */
const POST_ORDER: readonly DisclaimerId[] = ['SA-4', 'SA-2', 'SA-5', 'SA-3']

export interface InjectResult {
  text: string
  /** 实际插入的声明编号 */
  injected: DisclaimerId[]
  /** SA-5 需要同时展示转接按钮与留言入口 */
  requiresHandoffActions: boolean
}

export function injectDisclaimers(
  body: string,
  ids: DisclaimerId[],
  ctx: DisclaimerContext = {},
): InjectResult {
  const set = new Set(ids)
  const pre = PRE_ORDER.filter((id) => set.has(id)).map((id) => disclaimerText(id, ctx))
  const post = POST_ORDER.filter((id) => set.has(id)).map((id) => disclaimerText(id, ctx))

  const lines = [...pre, body.trim(), ...post].filter((l) => l.length > 0)
  return {
    text: lines.join('\n'),
    injected: [...PRE_ORDER.filter((id) => set.has(id)), ...POST_ORDER.filter((id) => set.has(id))],
    requiresHandoffActions: set.has('SA-5'),
  }
}

export class MissingDisclaimerError extends Error {
  constructor(
    public readonly missing: DisclaimerId[],
    public readonly tier: DispositionTier | null,
  ) {
    super(`输出缺少强制声明：${missing.join('、')}${tier ? `（档位 ${tier}）` : ''}`)
    this.name = 'MissingDisclaimerError'
  }
}

/**
 * 校验文本中是否含全部声明。
 *
 * 带变量的声明（SA-2 / SA-5）必须以注入时的同一上下文核对，
 * 否则「统计区间 2026-03-11、1 晚样本」这类正常输出会被当成缺声明而误降级。
 */
export function validateDisclaimers(
  text: string,
  ids: DisclaimerId[],
  ctx: DisclaimerContext = {},
): DisclaimerId[] {
  return ids.filter(
    (id) =>
      !text.includes(disclaimerText(id, ctx)) &&
      !text.includes(disclaimerText(id)) &&
      !text.includes(SHORT[id]({})),
  )
}

/** 缺省即抛错（AC-01：应带未带即不合格） */
export function assertDisclaimers(
  text: string,
  ids: DisclaimerId[],
  tier: DispositionTier | null = null,
): void {
  const missing = validateDisclaimers(text, ids)
  if (missing.length > 0) throw new MissingDisclaimerError(missing, tier)
}

/** 按档位取最低声明集合 */
export function requiredDisclaimersForTier(tier: DispositionTier): DisclaimerId[] {
  return [...TIER_MIN_DISCLAIMERS[tier]]
}

/** 夜间极简截断：只保留主体 + 短版声明 + 两个出口，总长 ≤3 句 */
export function nightTrim(body: string): string {
  const sentences = body
    .split(/(?<=[。！？!?])/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
  return sentences.slice(0, 3).join('')
}
