/**
 * PG-06 能力入口清单（FR-CHAT-03，Q3 裁决）。
 *
 * 6 行 = 六大能力同一套命名与顺序：智能准备 / 实时监测 / 报告与洞察 /
 * 慢病管理 / 生活方式 / 智能交互；第 6 项是「输入框 + 快捷提问」，
 * 是前五项能力的公共出口。转人工是常驻出口，不计入能力入口数量。
 * 未开通项标注「暂未开放」，不灰置、可点开说明并给替代路径。
 */

import { copyCohort, isUntreated, type CopyCohort } from '@/lib/copy/visit-copy'

export type CapabilityId = 'prepare' | 'monitor' | 'reports' | 'chronic' | 'lifestyle' | 'chat'

export interface CapabilityStatusInput {
  deviceModel: string | null
  /** 最近一夜日期；无数据为 null */
  latestNight: string | null
  /** 近 14 晚有效样本 */
  sampleNights: number
  /** 当前是否夜间极简时段 */
  nightMinimal: boolean
  /** 文案分支：PB-3 / 未知不出现「复诊」 */
  cohort?: CopyCohort
}

export interface CapabilityItem {
  id: CapabilityId
  label: string
  /** 一句边界说明 */
  boundary: string
  status: string
  available: boolean
  /** 统一对话流入口（PRD：入口点击进入对话，不跳独立模块首页） */
  href: string
  /**
   * 主按钮标签（默认「去对话」）。落地不是对话答案而是具体页面时，
   * 标签必须写实际动作，避免「去对话」却直达材料页的错位。
   */
  actionLabel?: string
  /** 已有独立落点时给次入口 */
  pageHref?: string
  /** 未开通时的替代路径 */
  note?: string
}

export const CAPABILITY_COUNT = 6

export const UNAVAILABLE_STATUS = '暂未开放'

/** 第 6 项「智能交互」聚焦输入框，不新增独立页（WF-01） */
export const CHAT_ENTRY_HREF = '/chat?focus=input'

export function capabilityList(input: CapabilityStatusInput): CapabilityItem[] {
  const untreated = isUntreated(copyCohort(input.cohort))
  const material = untreated ? '就诊材料' : '复诊材料'
  return [
    {
      id: 'prepare',
      label: '智能准备',
      boundary: '只做睡前与佩戴前的准备核对，不修改任何设备设置与治疗参数。',
      status: '今晚要做的 · 可开始',
      available: true,
      href: '/chat?q=配对和自检怎么开始',
      pageHref: '/readiness',
    },
    {
      id: 'monitor',
      label: '实时监测',
      boundary: '只给操作动作，不含治疗参数数值；夜间回答不超过 3 句。',
      status: input.nightMinimal ? '夜间简短模式（≤3 句）' : '设备运行中',
      available: true,
      href: '/chat?q=漏气怎么办',
      pageHref: '/using',
    },
    {
      id: 'reports',
      label: '报告与洞察',
      boundary: '数据来自设备，只解释数据与趋势，不做诊断、不判断严重程度。',
      status: input.latestNight
        ? input.sampleNights > 0
          ? `昨夜 ${input.latestNight} 摘要已生成 · 有 ${input.sampleNights} 个夜晚可用`
          : `昨夜 ${input.latestNight} 摘要已生成`
        : '昨夜数据未上报',
      available: true,
      href: '/chat?q=昨夜的数据怎么看',
      pageHref: '/reports/morning',
    },
    {
      id: 'chronic',
      label: '慢病管理',
      boundary: `${material}字段逐项可勾选，不代替医生判断；随访计划暂未开放。`,
      status: `${material}可用；随访计划暂未开放`,
      available: true,
      href: untreated ? '/chat?q=生成沟通材料' : '/chat?q=生成复诊材料',
      pageHref: '/reports/visit-pack',
      // 该入口经对话直接落到材料页，标签按实际动作写「去准备…材料」
      actionLabel: `去准备${material}`,
    },
    {
      id: 'lifestyle',
      label: '生活方式',
      boundary: '无独立模块；生活方式问题在对话里回答，不做打卡与家人协同。',
      status: UNAVAILABLE_STATUS,
      available: false,
      href: '/chat?q=睡前喝酒会影响呼吸吗',
      note: '替代路径：直接在对话里问作息、运动与饮食。',
    },
    {
      id: 'chat',
      label: '智能交互',
      boundary: '输入框 + 快捷提问，是前五项能力的公共出口，不新增独立模块。',
      status: '直接提问',
      available: true,
      href: CHAT_ENTRY_HREF,
    },
  ]
}
