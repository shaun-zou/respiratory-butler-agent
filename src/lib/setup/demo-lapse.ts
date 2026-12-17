/**
 * 演示触发：`?demo=lapse`（T5 / BB-5）。
 *
 * 只在非生产环境生效；生产忽略，不影响真实判定与阈值。
 * 注入方式是把最近 3 晚置为未使用，仍交给 detectLapseSignal 按同一规则识别。
 */

import type { NightMetrics } from '@/lib/rules/metrics'

export function demoLapseEnabled(env: Record<string, string | undefined>): boolean {
  return env.APP_ENV !== 'production'
}

/** 把最近 3 晚的戴机时长置 0，保持其余夜晚的真实记录 */
export function applyDemoLapse(nights: NightMetrics[]): NightMetrics[] {
  const sorted = [...nights].sort((a, b) => b.nightDate.localeCompare(a.nightDate))
  const cutoff = new Set(sorted.slice(0, 3).map((n) => n.nightDate))
  return nights.map((n) => (cutoff.has(n.nightDate) ? { ...n, usageMinutes: 0, adherenceOk: false } : n))
}
