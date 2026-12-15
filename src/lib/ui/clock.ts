/**
 * 可注入时钟（UI-2 夜间路由守卫）。
 *
 * 守卫必须在服务端判定时段，但测试与端到端不能依赖运行时的真实时间：
 * 通过 APP_NOW（ISO 字符串）把「现在」固定下来，不传则用系统时间。
 */
export function resolveNow(raw: string | undefined = process.env.APP_NOW, fallback?: Date): Date {
  if (raw) {
    const parsed = new Date(raw)
    if (!Number.isNaN(parsed.getTime())) return parsed
  }
  return fallback ?? new Date()
}

/** 夜间顶栏/说明用时间标签，例如「23:40」 */
export function timeLabel(at: Date): string {
  const hh = String(at.getHours()).padStart(2, '0')
  const mm = String(at.getMinutes()).padStart(2, '0')
  return `${hh}:${mm}`
}
