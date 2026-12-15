/**
 * PG-06 能力入口清单（FR-CHAT-03）。
 *
 * 6 项一行一能力，每项一句边界说明 + 当前状态；未开通项标注「首发版本不含」。
 * 清单与对话页实际可承接的能力一致：只列已接入 `/api/chat`、`/handoff`、`/night`、
 * `/reports/*` 的能力，未排期的能力一律置灰并给替代路径。
 */

export type CapabilityId = 'data' | 'wear' | 'pairing' | 'reports' | 'handoff' | 'chronic'

export interface CapabilityStatusInput {
  deviceModel: string | null
  /** 最近一夜日期；无数据为 null */
  latestNight: string | null
  /** 近 14 晚有效样本 */
  sampleNights: number
  /** 当前是否服务时段 */
  handoffOpen: boolean
  /** 当前是否夜间极简时段 */
  nightMinimal: boolean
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
  /** 已有独立落点时给次入口 */
  pageHref?: string
  /** 未开通时的替代路径 */
  note?: string
}

export const CAPABILITY_COUNT = 6

export const UNAVAILABLE_STATUS = '首发版本不含'

export function capabilityList(input: CapabilityStatusInput): CapabilityItem[] {
  return [
    {
      id: 'data',
      label: '数据解读',
      boundary: '只解释你的设备数据与趋势，不做诊断、不判断严重程度。',
      status: input.latestNight ? `昨夜 ${input.latestNight} 摘要已生成` : '昨夜数据未上报',
      available: true,
      href: '/chat?q=昨夜的数据怎么看',
      pageHref: '/reports/morning',
    },
    {
      id: 'wear',
      label: '佩戴与夜间不适',
      boundary: '只给操作动作，不含治疗参数数值；夜间回答不超过 3 句。',
      status: input.nightMinimal ? '夜间极简中（≤3 句）' : '覆盖漏气 / 憋闷 / 口干 / 压迫四类卡点',
      available: true,
      href: '/chat?q=漏气怎么办',
      pageHref: '/prewear',
    },
    {
      id: 'pairing',
      label: '设备配对与自检',
      boundary: '只读取设备信息，不修改任何设备设置与治疗参数。',
      status: input.deviceModel ? `设备已连接 · ${input.deviceModel}` : '还没有绑定设备',
      available: input.deviceModel !== null,
      href: '/chat?q=设备怎么配对',
      pageHref: '/setup',
      note: input.deviceModel ? undefined : '替代路径：先完成配对，再回来问数据。',
    },
    {
      id: 'reports',
      label: '报告与复诊材料',
      boundary: '设备端口径，非诊断结论；复诊材料字段可逐项勾选。',
      status: input.sampleNights > 0 ? `可生成（样本 ${input.sampleNights} 晚）` : '样本不足，先记录',
      available: true,
      href: '/chat?q=生成复诊材料',
      pageHref: '/reports/visit-pack',
    },
    {
      id: 'handoff',
      label: '转人工',
      boundary: '人工接手后 Agent 退居旁路；工单需你确认后才提交。',
      status: input.handoffOpen ? '服务时段内，可转接' : '非服务时段，可留言或预约回电',
      available: true,
      href: '/handoff',
    },
    {
      id: 'chronic',
      label: '慢病管理与生活方式',
      boundary: '首发版本不含随访计划、生活方式打卡与家人协同。',
      status: UNAVAILABLE_STATUS,
      available: false,
      href: '/chat?q=复诊材料怎么准备',
      note: '替代路径：先用复诊材料与对话里的生活方式问答。',
    },
  ]
}
