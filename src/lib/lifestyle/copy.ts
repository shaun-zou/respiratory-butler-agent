/**
 * BE-07：生活方式文案（FR-LIFE-02/04/05/06/13，合规边界 D-10 / A-5）。
 *
 * 硬约束：
 * - 不做疗效承诺：不出现「治愈 / 替代治疗 / 保证 / 一定 / 降低 AHI / 改善依从性」等；
 * - 不做诊断与严重程度判断：不出现「确诊 / 正常 / 异常 / 严重 / 轻度」；
 * - 不写因果定论：不出现「因为 / 导致 / 引起 / 造成 / 所以」；
 * - 不指责断签：不使用「连续中断 / 失败 / 又没做」等负向评价；
 * - 缺失一律 null：无数据时不写「0 次」「没用」。
 *
 * 本模块只生成模板化文案，不接收自由文本拼接；用户备注由数据层原样保存，不由本模块解释。
 */

import type {
  LifestyleAttributionConclusion,
  LifestyleCheckinEvidence,
  LifestyleCheckinStatus,
  LifestyleFactorCode,
} from '@/lib/db/schema'
import { LIFESTYLE_FACTOR_LABELS } from '@/lib/lifestyle/library'

/** 全局固定声明：所有生活方式页面/接口都可直接复用 */
export const LIFESTYLE_GENERAL_NOTE = '非医疗建议，不构成诊断或治疗建议。'

/** FR-LIFE-13 / A-5：归因固定标注，不允许改成因果结论 */
export const NO_CAUSAL_LABEL = '观察到变化，不构成因果结论。'

/**
 * 归因按结论返回四态标注（FE-07 复核 P1）：
 * 不再对所有结论固定「观察到变化」；四种结论各有自己的措辞，且统一带「不构成因果结论」。
 */
export const CAUSAL_LABELS: Record<LifestyleAttributionConclusion, string> = {
  observed: '观察到变化，不构成因果结论。',
  not_observed: '未观察到变化，不构成因果结论。',
  cannot_attribute: '本期无法单独归因，不构成因果结论。',
  insufficient_sample: '样本不足，只展示趋势，不构成因果结论。',
}

/**
 * 按有效结论返回 four-state 标注：
 * - 样本晚数缺失或 <3：一律 `insufficient_sample`，不出现「观察到变化」；
 * - 有结论按结论；结论缺失按「本期无法单独归因」，不代替用户下结论。
 */
export function causalLabelFor(
  conclusion: LifestyleAttributionConclusion | null,
  sampleNights: number | null,
): string {
  if (sampleNights === null || sampleNights < 3) return CAUSAL_LABELS.insufficient_sample
  if (conclusion === null) return CAUSAL_LABELS.cannot_attribute
  return CAUSAL_LABELS[conclusion]
}

/** 文案自检词表：只用于 BE-07 生成的模板文案，不扫描用户自由输入 */
export const LIFESTYLE_COPY_FORBIDDEN = [
  '治愈',
  '替代治疗',
  '替代就医',
  '保证',
  '一定',
  '确诊',
  '严重程度',
  '降低 AHI',
  '降低AHI',
  '改善依从性',
  '因为',
  '导致',
  '引起',
  '造成',
  '所以',
  '连续中断',
  '失败',
  '又没做',
] as const

/** 断签低压询问：三个选项平级，不展示历史完成率对比 */
export const INTERRUPTION_OPTIONS = [
  { key: 'pause_week', label: '暂停一周' },
  { key: 'smaller_task', label: '换个更小的任务' },
  { key: 'skip_for_now', label: '这次先不做' },
] as const

export type InterruptionOptionKey = (typeof INTERRUPTION_OPTIONS)[number]['key']

export function interruptionCopy(): string {
  return '最近是不是太忙？要不要把计划减到一件。'
}

/** 暂停计划期末（周末）的一次恢复询问：确认后服务端留痕，不再重复 */
export const PAUSE_RESUME_OPTIONS = [
  { key: 'resume_plan', label: '恢复计划' },
  { key: 'keep_paused', label: '再暂停一周' },
] as const

export type PauseResumeOptionKey = (typeof PAUSE_RESUME_OPTIONS)[number]['key']

export function pauseResumeCopy(): string {
  return '计划暂停到本周末，想继续的话可以随时恢复。'
}

export function factorLabel(factor: LifestyleFactorCode): string {
  return LIFESTYLE_FACTOR_LABELS[factor]
}

/**
 * 打卡反馈（FR-LIFE-04）：最多 2 句，具体但不评价人。
 *
 * - 有设备数据且一致/不一致时才提「设备数据」；
 * - 无设备数据只说「已记录」，并说明下次可对比的时间；
 * - 三态都不使用负向评价。
 */
export function buildCheckinFeedback(
  status: LifestyleCheckinStatus,
  evidenceStatus: LifestyleCheckinEvidence | null,
): string {
  if (evidenceStatus === 'no_device_data') {
    return '已记录。这次没有可对比的设备数据，下次有数据时再看变化。'
  }
  if (status === 'done') {
    if (evidenceStatus === 'mismatch') {
      return '已记录今天的完成情况。设备数据和打卡不一致，这次以设备数据为准。'
    }
    return evidenceStatus === 'consistent'
      ? '已记录今天的完成情况，设备数据与打卡一致。'
      : '已记录今天的完成情况。'
  }
  if (status === 'alternative') {
    return evidenceStatus === 'mismatch'
      ? '已记录你换的做法；设备数据与打卡不一致，我们先以设备数据为准。'
      : '已记录你换的做法。'
  }
  return evidenceStatus === 'mismatch'
    ? '已记录今天的实际情况；设备数据与打卡不一致，我们先以设备数据为准。'
    : '已记录今天的实际情况。明天可以试试更小的版本。'
}

export interface TipCopyInput {
  factor: LifestyleFactorCode
  actionText: string
  fallbackAction: string | null
  timeAnchorLabel: string
}

/** 提示文案（FR-LIFE-05）：只描述今天可做的一件小事，不承诺结果 */
export function buildTipCopy(input: TipCopyInput): string {
  const fallback = input.fallbackAction ? `，做不到也可以换成「${input.fallbackAction}」` : ''
  return `${input.timeAnchorLabel}可以试一件小事：${input.actionText}${fallback}。做到就算完成。`
}

export const TIME_ANCHOR_LABELS: Record<string, string> = {
  after_device_off: '摘机后',
  after_dinner: '晚饭后',
  before_bed: '睡前',
  morning_digest: '晨间摘要时',
  bedtime_prep: '睡前准备时',
  home_card: '在首页卡片里',
  other: '今天',
}

export function timeAnchorLabel(anchor: string | null): string {
  if (!anchor) return '今天'
  return TIME_ANCHOR_LABELS[anchor] ?? '今天'
}

/** 计划选择理由的兜底文案：不编造证据，只说明本周先做一件 */
export function defaultSelectionReason(factor: LifestyleFactorCode): string {
  return `按已确认的排序，本周先做${factorLabel(factor)}这一件。`
}

export function defaultObservationReason(factor: LifestyleFactorCode): string {
  return `${factorLabel(factor)}本周先观察，不单独安排主攻。`
}

/** 数据不足时不给主攻结论（FR-LIFE-01 异常分支） */
export const INSUFFICIENT_DATA_NOTE = '有效数据不足 3 晚，本周只做观察，不下主攻结论。'

/** 有数据但排序权重未确认/无合适候选时，不编造「数据不足」 */
export const NO_PRIMARY_NOTE = '本期没有指定主攻因素，先保留观察；排序权重待确认。'

export const PARKED_NOTE = '其他因素这周先不动。'

/** 文案自检：命中任一词即抛错，测试与接口共用 */
export function assertCompliantLifestyleCopy(text: string): void {
  for (const word of LIFESTYLE_COPY_FORBIDDEN) {
    if (text.includes(word)) {
      throw new Error(`生活方式文案含禁用表述「${word}」：${text}`)
    }
  }
}

/** 句子数（中文句号/问号/感叹号）用于验收「单条反馈 ≤2 句」 */
export function sentenceCount(text: string): number {
  const matches = text.match(/[。！？!?]/g)
  return matches ? matches.length : 0
}
