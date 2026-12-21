/**
 * BE-07：生活方式本地日历工具。
 *
 * 周计划统一按周一作为 `week_start`（DATA-03 §9 A-2 / §10 P2-5 由 BE-07 统一口径），
 * 打卡仍按本地日 `YYYY-MM-DD`，不并入治疗夜 `20:00–次日 12:00`（DATA-03 §9 A-3）。
 * 所有函数只做日期换算，不做时区数据库查询；当前运行时按服务器本地时区（Asia/Shanghai）。
 */

/** 本地日 YYYY-MM-DD（避免 toISOString 的 UTC 偏移把日期挪前一天） */
export function localDateKey(value: Date): string {
  const y = value.getFullYear()
  const m = String(value.getMonth() + 1).padStart(2, '0')
  const d = String(value.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/** 用本地中午构造 Date，避免夏令时/零点边界把日期归一化到前一天 */
export function parseLocalDate(value: string): Date {
  return new Date(`${value}T12:00:00`)
}

export function addDays(value: string, days: number): string {
  const date = parseLocalDate(value)
  date.setDate(date.getDate() + days)
  return localDateKey(date)
}

/** 两个本地日之间的整数天差（to - from） */
export function diffDays(from: string, to: string): number {
  const a = parseLocalDate(from).getTime()
  const b = parseLocalDate(to).getTime()
  return Math.round((b - a) / 86400000)
}

/** 该日期所在周的周一 */
export function mondayOf(value: string): string {
  const date = parseLocalDate(value)
  const day = date.getDay() // 0=周日
  const offset = day === 0 ? -6 : 1 - day
  return addDays(value, offset)
}

export function isMonday(value: string): boolean {
  return parseLocalDate(value).getDay() === 1
}

/** 周内第几天（周一=0 … 周日=6） */
export function weekdayIndex(value: string): number {
  const day = parseLocalDate(value).getDay()
  return day === 0 ? 6 : day - 1
}
