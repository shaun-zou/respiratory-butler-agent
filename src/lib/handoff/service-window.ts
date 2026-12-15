/**
 * PG-18 转人工承接的服务时段态（FR-CHAT-07 / HO 二、五节）。
 *
 * 口径：服务时段内可转接也可留言；非服务时段只留留言与预约回电，不静默挂起。
 * 具体时段为 MVP 占位（运营值班表未定），已登记为待负责人拍板项；
 * 时段文案与 SA-5 共用 SERVICE_HOURS_LABEL，各处禁止手写时段（Q5）。
 */

export const SERVICE_START_HOUR = 9
export const SERVICE_END_HOUR = 21
export const SERVICE_HOURS_LABEL = '每日 9:00–21:00'

export interface ServiceWindowState {
  open: boolean
  hours: string
  label: string
  canTransfer: boolean
  canMessage: boolean
  canCallback: boolean
  notice: string
}

export function serviceWindowState(at: Date = new Date()): ServiceWindowState {
  const hour = at.getHours()
  const open = hour >= SERVICE_START_HOUR && hour < SERVICE_END_HOUR
  return {
    open,
    hours: SERVICE_HOURS_LABEL,
    label: open ? '服务时段内' : '非服务时段',
    canTransfer: open,
    canMessage: true,
    canCallback: true,
    // 非服务时段只留留言，不显示转接按钮；提示条与 SA-5 同一口径（Q5）
    notice: open
      ? `当前为服务时段（${SERVICE_HOURS_LABEL}），可转接人工，也可以先留言或预约回电。`
      : `当前为非服务时段（${SERVICE_HOURS_LABEL}），可先留言或预约回电，我们会在下一个服务时段回复；紧急情况请拨打 120。`,
  }
}
