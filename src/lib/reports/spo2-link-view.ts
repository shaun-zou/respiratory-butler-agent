/**
 * FE-02 血氧联动置顶卡展示口径（M2-1；PRD AR-09 / AR-10，M2 范围 S3，AC-32 回归）。
 *
 * 只读 `MorningReportPayload.spo2Link`，不在前端重算 88% / 12 分钟、不改 guard/ 判定：
 * - 只认 `placement.slot = morning_top` 且 `push = false`（站内强标记，不新增推送）；
 * - 首次日间联动（linked）与「同夜已触达」的重复打开（duplicate + record.delivered）
 *   都出卡：刷新后卡片不消失，但 FE 不发任何事件、不重复触达；
 * - night_record_only / below_threshold / unsupported / parse_error / no_samples / null
 *   一律不出卡；分钟数缺失即不出卡，绝不显示成 0；
 * - 话术与出口沿用 AR-09 台账（`src/lib/agent/templates.ts`），不在这里新造医学结论。
 */

import { AR_TEMPLATES, renderTemplate, type ArTemplate } from '@/lib/agent/templates'
import { disclaimerText } from '@/lib/guard/disclaimers'
import type { Spo2LinkPayload } from '@/lib/reports/morning'
import type { MorningActionView } from '@/lib/reports/morning-view'

/** 卡片标签与机制说明：只说明站内提醒，不描述医学结论 */
export const SPO2_LINK_CARD_LABEL = '血氧提醒'
export const SPO2_LINK_CARD_TITLE = '昨夜血氧提醒'
export const SPO2_LINK_CARD_NOTE = '仅站内提醒，不新增推送'

/**
 * AR-09 台账出口 → 现有落点（出口 0 死链）：
 * - 就医指引：走既有「就医」语义通道（服务端固定 SA-6 + 120/转人工），不新建页面；
 * - 转人工：进既有模拟坐席台。
 * 标签直接取 AR-09 模板的 exits，避免与话术台账分叉。
 */
const EXIT_HREF: Record<string, string> = {
  就医指引: `/chat?q=${encodeURIComponent('就医')}`,
  转人工: '/handoff',
}

export interface Spo2LinkCardView {
  /** 卡片标题（站内强标记） */
  title: string
  /** 标签：说明这是哪类提醒 */
  label: string
  /** AR-09 话术（含昨夜低于 88% 的累计分钟） */
  headline: string
  /** 机制说明：仅站内、不新增推送 */
  note: string
  /** AR-09 强制声明 SA-3（短版，页面末尾仍保留完整 SA-3） */
  disclaimer: string
  /** 就医 / 转人工出口 */
  exits: MorningActionView[]
}

function ar09Template(): ArTemplate {
  const template = AR_TEMPLATES.find((item) => item.id === 'AR-09')
  if (!template) throw new Error('话术台账缺少 AR-09 模板')
  return template
}

/**
 * 是否应在晨间摘要顶部出卡。
 *
 * 顺序：载荷 → 置顶槽位 → 判定状态 → 真实触达（duplicate）→ 有效分钟数。
 * 任何一步不成立都返回 null，缺失不当 0。
 */
export function buildSpo2LinkCard(
  link: Spo2LinkPayload | null | undefined,
): Spo2LinkCardView | null {
  if (!link) return null

  const placement = link.placement
  if (!placement || placement.slot !== 'morning_top' || placement.push !== false) return null

  // 只允许日间联动与「已触达过的重复打开」；夜间只落库、未达阈值等一律不出卡
  if (link.status !== 'linked' && link.status !== 'duplicate') return null
  // duplicate 必须确认真实触达过，否则刷新会凭空造出一张卡
  if (link.status === 'duplicate' && link.record?.delivered !== true) return null

  const minutes = link.minutes
  if (typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes <= 0) return null

  const template = ar09Template()
  return {
    title: SPO2_LINK_CARD_TITLE,
    label: SPO2_LINK_CARD_LABEL,
    headline: renderTemplate(template.template, { spo2_minutes: minutes }),
    note: SPO2_LINK_CARD_NOTE,
    disclaimer: disclaimerText('SA-3', { short: true }),
    exits: template.exits.flatMap((label) => {
      const href = EXIT_HREF[label]
      return href ? [{ label, href }] : []
    }),
  }
}
