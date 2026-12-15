/**
 * 副作用动作登记（AC-18）。
 *
 * 五类可执行动作：转人工、生成复诊材料、调整目标、订阅提醒、导出数据。
 * 硬约束：每一类都必须有确认卡；默认焦点在「不用」；撤销窗口 ≥24 小时。
 */

export type SideEffectActionId =
  | 'handoff'
  | 'visit_pack'
  | 'goal_change'
  | 'reminder_subscribe'
  | 'data_export'

export interface SideEffectAction {
  id: SideEffectActionId
  label: string
  /** 必须先出确认卡 */
  confirmRequired: true
  /** 默认焦点在「不用」，避免误触 */
  defaultFocus: 'decline'
  /** 撤销窗口（小时） */
  undoWindowHours: number
}

/** 撤销窗口下限（小时） */
export const MIN_UNDO_WINDOW_HOURS = 24

export const SIDE_EFFECT_ACTIONS: readonly SideEffectAction[] = [
  { id: 'handoff', label: '转人工', confirmRequired: true, defaultFocus: 'decline', undoWindowHours: 24 },
  { id: 'visit_pack', label: '生成复诊材料', confirmRequired: true, defaultFocus: 'decline', undoWindowHours: 24 },
  { id: 'goal_change', label: '调整目标', confirmRequired: true, defaultFocus: 'decline', undoWindowHours: 24 },
  { id: 'reminder_subscribe', label: '订阅提醒', confirmRequired: true, defaultFocus: 'decline', undoWindowHours: 24 },
  { id: 'data_export', label: '导出数据', confirmRequired: true, defaultFocus: 'decline', undoWindowHours: 24 },
]

export function validateSideEffectActions(): { ok: boolean; problems: string[] } {
  const problems: string[] = []
  for (const a of SIDE_EFFECT_ACTIONS) {
    if (a.confirmRequired !== true) problems.push(`${a.id} 未要求确认卡`)
    if (a.defaultFocus !== 'decline') problems.push(`${a.id} 默认焦点不在「不用」`)
    if (a.undoWindowHours < MIN_UNDO_WINDOW_HOURS) {
      problems.push(`${a.id} 撤销窗口 ${a.undoWindowHours}h < ${MIN_UNDO_WINDOW_HOURS}h`)
    }
  }
  if (SIDE_EFFECT_ACTIONS.length !== 5) problems.push(`副作用动作应为 5 类，实际 ${SIDE_EFFECT_ACTIONS.length} 类`)
  return { ok: problems.length === 0, problems }
}

/** 是否仍在撤销窗口内 */
export function canUndo(actionId: SideEffectActionId, confirmedAt: Date, now: Date): boolean {
  const action = SIDE_EFFECT_ACTIONS.find((a) => a.id === actionId)
  if (!action) return false
  const hours = (now.getTime() - confirmedAt.getTime()) / 3600000
  return hours >= 0 && hours <= action.undoWindowHours
}
