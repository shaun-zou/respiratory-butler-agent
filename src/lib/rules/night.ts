/**
 * 治疗夜口径（DR-04）—— 全工程唯一实现。
 *
 * 治疗夜 = 当日 20:00 至次日 12:00 归为同一夜；跨零点合并计算；
 * 白天补觉单独记账（is_nap），不并入当夜达标判定。
 *
 * 首页摘要、报告页、周报、依从性统计、复诊材料全部调 resolveNight()。
 * 这是 AC-09「三处完全一致」的唯一保证方式。
 */

export const NIGHT_WINDOW_START_HOUR = 20
export const NIGHT_WINDOW_END_HOUR = 12

/** 补觉判定：落在 12:00–20:00 之间且不属于任一治疗夜的段 */
export function isNapWindow(ts: Date): boolean {
  const h = ts.getHours()
  return h >= NIGHT_WINDOW_END_HOUR && h < NIGHT_WINDOW_START_HOUR
}

export interface NightResolution {
  /** 治疗夜标识，格式 YYYY-MM-DD，指该夜「开始日」的本地日期 */
  nightDate: string
  /** 该时间点是否落在治疗夜窗口内 */
  inWindow: boolean
  /** 是否为白天补觉（不并入达标判定） */
  isNap: boolean
}

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

function formatLocalDate(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/**
 * 把任意时间点归到治疗夜。
 *
 * - 20:00 之后 → 归入当天开始的治疗夜
 * - 次日 12:00 之前 → 归入前一天开始的治疗夜（跨零点合并）
 * - 12:00–20:00 → 白天补觉，单独记账
 *
 * @param ts 本地时间（调用方负责时区转换）
 */
export function resolveNight(ts: Date): NightResolution {
  const h = ts.getHours()

  if (h >= NIGHT_WINDOW_START_HOUR) {
    return { nightDate: formatLocalDate(ts), inWindow: true, isNap: false }
  }

  if (h < NIGHT_WINDOW_END_HOUR) {
    const prev = new Date(ts.getTime())
    prev.setDate(prev.getDate() - 1)
    return { nightDate: formatLocalDate(prev), inWindow: true, isNap: false }
  }

  return { nightDate: formatLocalDate(ts), inWindow: false, isNap: true }
}

/**
 * 给定治疗夜标识，返回该夜窗口的起止时间。
 * 结束时间为「次日 12:00」，左闭右开。
 */
export function nightWindowBounds(nightDate: string): { start: Date; end: Date } {
  const [y, m, d] = nightDate.split('-').map(Number)
  if (!y || !m || !d) {
    throw new Error(`非法治疗夜标识：${nightDate}`)
  }
  const start = new Date(y, m - 1, d, NIGHT_WINDOW_START_HOUR, 0, 0, 0)
  const end = new Date(y, m - 1, d + 1, NIGHT_WINDOW_END_HOUR, 0, 0, 0)
  return { start, end }
}

/** 判断两个时间点是否属于同一治疗夜 */
export function sameNight(a: Date, b: Date): boolean {
  const ra = resolveNight(a)
  const rb = resolveNight(b)
  return ra.inWindow && rb.inWindow && ra.nightDate === rb.nightDate
}
