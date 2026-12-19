/**
 * PB-3 无设备关注者最小支持（M1，PRD 决策 B-4a / EX-01 / AR-24）。
 *
 * 只做入口分流与出口动作：
 * - 首页区分「未绑定设备」与「已绑定但昨夜未使用」（EX-01 / EX-02 不混用）；
 * - 对话 cohort 从 URL 读取并透传，默认仍为 PB-2；
 * - AR-24 的两个出口落成真实动作（先聊 / 预约咨询），完整自评按 B-4a 留在 M2。
 *
 * 本模块不参与 guard 判定，不改阈值、不改 AR-24 拒答话术。
 */

import type { Cohort } from '@/lib/tracking/events'
import { APPLY_ADVICE_EXIT } from '@/lib/chat/apply-advice'
import { isDeviceClarifyOption } from '@/lib/chat/device-clarify'
import { isMedicalExit } from '@/lib/chat/medical-advice'

export const PB3_COHORT = 'PB-3' as const
export const DEFAULT_COHORT = 'PB-2' as const

/**
 * 快捷卡片问法：命中边界场景（AA-6），回答「不能诊断 + 整理就医材料」，
 * 比「要不要就医」更贴近 M1 已支持的确定性能力。
 * 卡片标题与发送文本共用这一个字符串，避免标题/内容不一致。
 */
export const PB3_QUICK_ASK_PROMPT = '打鼾、憋醒是不是睡眠呼吸暂停？'
export const PB3_QUICK_ASK_LABEL = PB3_QUICK_ASK_PROMPT
/** PB-3 入口问题：只问就医提示，不诱导自评结论 */
export const PB3_PROMPT = '晚上打鼾、白天犯困，需要检查吗？'
/** 首页「没有设备？先聊聊」是入口卡：只进 PB-3 对话，不带问题、不自动发送 */
export const PB3_CHAT_HREF = `/chat?cohort=PB-3`
/**
 * 具体问题卡才带 `?q=`（点开即问）。
 * 入口卡与具体问题卡必须分开：入口卡带问题会让用户还没选就被带进一次问答。
 */
export const PB3_QUICK_ASK_HREF = `/chat?cohort=PB-3&q=${encodeURIComponent(PB3_QUICK_ASK_PROMPT)}`

/** PB-3 进入对话后的话题选择：点选才发送，不自动发消息 */
export const PB3_TOPICS = [PB3_PROMPT, '需要买家用呼吸机吗？', PB3_QUICK_ASK_PROMPT] as const

/**
 * 入口卡与具体问题卡的分界：只有带具体问题（`?q=` 非空）才允许进对话后自动发送。
 * 入口卡（先聊聊 / 看看能做什么）只进对话展示空态与话题选择。
 */
export function isConcreteQuestion(q: string | null | undefined): boolean {
  return Boolean(q && q.trim().length > 0)
}

/** AR-24 出口动作文案（核心拒答话术不变，只把无落点的按钮换成真实动作） */
export const AR24_CHAT_EXIT = '先聊聊'
export const AR24_HANDOFF_EXIT = '预约咨询'

/** URL/查询参数里的 cohort；非法值按默认 PB-2 处理 */
export function parseCohort(value: string | null | undefined): Cohort {
  return value === 'PB-1' || value === 'PB-3' ? value : DEFAULT_COHORT
}

/** PB-3 即无设备关注者：首页不进入取数，也不显示「昨夜未使用」 */
export function isNoDeviceCohort(cohort: Cohort): boolean {
  return cohort === PB3_COHORT
}

/** PB-3 无设备态不加载设备指标/事件，避免回答引用不存在的设备数据 */
export function shouldLoadDeviceData(cohort: Cohort): boolean {
  return cohort !== PB3_COHORT
}

export type HomeEmptyKind = 'no_device' | 'not_used' | null

/**
 * 首页空态判定的唯一口径。
 * 未绑定设备优先于「昨夜未使用」：无设备用户永远不会看到后者（EX-01 / EX-02）。
 */
export function homeEmptyKind(input: { cohort: Cohort; morningEmpty: boolean }): HomeEmptyKind {
  if (isNoDeviceCohort(input.cohort)) return 'no_device'
  if (input.morningEmpty) return 'not_used'
  return null
}

export const REPHRASE_EXIT = '重新描述'

export type ChatExitAction =
  | 'call'
  | 'handoff'
  | 'pb3_chat'
  | 'visit_pack'
  | 'apply_advice'
  | 'device_clarify'
  | 'medical_advice'
  | 'rephrase'
  | 'resend'

/** 单条出口的真实落点；未识别的出口仍按原提问重发 */
export function resolveExitAction(exit: string): ChatExitAction {
  if (/120|急救|急诊/.test(exit)) return 'call'
  // 「照这个做」是语义动作：带动作标识与服务端建议 id，不再当普通聊天文本重发
  if (exit === APPLY_ADVICE_EXIT) return 'apply_advice'
  // 「重新描述」只聚焦输入并回填上一问，不把按钮文字当提问发送
  if (exit === REPHRASE_EXIT) return 'rephrase'
  // QC-5：「机器/面罩」候选走二次分流，不把分类词原样发送
  if (isDeviceClarifyOption(exit)) return 'device_clarify'
  // 「就医 / 就医指引 / 就医路径」给固定 SA-6 + 120/转人工，不进澄清
  if (isMedicalExit(exit)) return 'medical_advice'
  if (exit === AR24_HANDOFF_EXIT || /转人工|转接|工单|留言|通知家人/.test(exit)) return 'handoff'
  if (exit === AR24_CHAT_EXIT) return 'pb3_chat'
  // 沟通/复诊材料直接导航 PG-15，不再当作聊天消息重发
  if (/生成沟通材料|复诊材料|沟通材料/.test(exit)) return 'visit_pack'
  return 'resend'
}

/** AR-24 命中时在对话气泡下补 M2 说明 */
export function shouldShowSelfCheckNote(ruleIds: readonly string[] | undefined): boolean {
  return ruleIds?.includes('AR-24') === true
}
