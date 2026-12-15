/**
 * 夜间两个时段的独立实现（T2-6，A-16）。
 *
 * 两个概念含义不同，必须分开实现：
 * - 夜间极简时段 23:00–06:00：管回答长度
 * - 夜间静默窗口 23:30–07:00：管推送
 *
 * 规则空隙：
 * - 23:00–23:30：极简已开、静默未到 → 回答极简，推送可发
 * - 06:00–07:00：极简已关、静默未结束 → 回答可展开，推送不可发
 */

export const MINIMAL_START_HOUR = 23
export const MINIMAL_END_HOUR = 6
export const SILENT_START_HOUR = 23
export const SILENT_START_MINUTE = 30
export const SILENT_END_HOUR = 7

export interface NightWindowState {
  /** 是否处于夜间极简时段（回答长度受限） */
  minimalMode: boolean
  /** 是否处于夜间静默窗口（推送被抑制） */
  silentWindow: boolean
}

function minutesOfDay(d: Date): number {
  return d.getHours() * 60 + d.getMinutes()
}

/** 区间可跨零点：start > end 表示跨零点 */
function inRange(min: number, start: number, end: number): boolean {
  if (start <= end) return min >= start && min < end
  return min >= start || min < end
}

const MINIMAL_START = MINIMAL_START_HOUR * 60
const MINIMAL_END = MINIMAL_END_HOUR * 60
const SILENT_START = SILENT_START_HOUR * 60 + SILENT_START_MINUTE
const SILENT_END = SILENT_END_HOUR * 60

export function nightWindowState(ts: Date): NightWindowState {
  const m = minutesOfDay(ts)
  return {
    minimalMode: inRange(m, MINIMAL_START, MINIMAL_END),
    silentWindow: inRange(m, SILENT_START, SILENT_END),
  }
}

/** 夜间极简时段内：回答 ≤3 句、澄清 ≤1 轮 */
export function isMinimalMode(ts: Date): boolean {
  return nightWindowState(ts).minimalMode
}

/** 夜间静默窗口内：LA-1~LA-3 只落库不触达 */
export function isSilentWindow(ts: Date): boolean {
  return nightWindowState(ts).silentWindow
}

/** 两个时段的错位区间，测试与文档用 */
export const GAP_MINIMAL_ONLY = { from: '23:00', to: '23:30' } as const
export const GAP_SILENT_ONLY = { from: '06:00', to: '07:00' } as const
