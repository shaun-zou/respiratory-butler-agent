/**
 * DATA-03：生活方式数据层公共校验与字典。
 *
 * 只做格式、枚举与「缺失写 null」的口径校验，不做任何医学判定、排序或归因计算。
 */

import { LIFESTYLE_FACTOR_CODES, type LifestyleFactorCode } from '@/lib/db/schema'

export const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/

export function assertUserId(userId: string): void {
  if (typeof userId !== 'string' || userId.trim() === '') {
    throw new Error('userId 不能为空')
  }
}

export function assertDate(value: string, label: string): void {
  if (!DATE_PATTERN.test(value)) {
    throw new Error(`${label} 必须是 YYYY-MM-DD：${value}`)
  }
  // 严格日历校验：避免 2026-02-31 被 Date 归一化成 3 月 3 日（DATA-01 P2-4 同类问题）
  const [year, month, day] = value.split('-').map(Number)
  const parsed = new Date(Date.UTC(year!, month! - 1, day!))
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month! - 1 ||
    parsed.getUTCDate() !== day
  ) {
    throw new Error(`${label} 不是合法日历日期：${value}`)
  }
}

export function assertDateRange(start: string, end: string): void {
  assertDate(start, 'periodStart')
  assertDate(end, 'periodEnd')
  if (start > end) {
    throw new Error(`periodStart 不能晚于 periodEnd：${start} > ${end}`)
  }
}

export function assertFactor(value: string, label = 'factor'): asserts value is LifestyleFactorCode {
  if (!(LIFESTYLE_FACTOR_CODES as readonly string[]).includes(value)) {
    throw new Error(`未知的生活方式因素（${label}）：${value}`)
  }
}

export function assertEnum<T extends string>(
  value: string,
  allowed: readonly T[],
  label: string,
): asserts value is T {
  if (!(allowed as readonly string[]).includes(value)) {
    throw new Error(`未知的${label}：${value}`)
  }
}

export function assertNonEmpty(value: string, label: string): void {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${label} 不能为空`)
  }
}

/** 可空正数：缺失写 null；显式传 0 视为拿 0 冒充缺失，直接拒绝 */
export function assertPositiveIntOrNull(value: number | null | undefined, label: string): void {
  if (value === undefined || value === null) return
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${label} 必须是正整数或 null（缺失不写 0）：${value}`)
  }
}

export function assertNullableString(value: string | null | undefined, label: string): void {
  if (value !== undefined && value !== null && typeof value !== 'string') {
    throw new Error(`${label} 必须是字符串或 null`)
  }
}

export function assertLevelOrNull(value: number | null | undefined, label = 'abilityLevel'): void {
  if (value === undefined || value === null) return
  if (!Number.isInteger(value) || value < 1 || value > 3) {
    throw new Error(`${label} 必须是 1~3 的整数或 null：${value}`)
  }
}

/**
 * 稳定序列化：对象键递归排序，避免 jsonb 读回时键顺序变化导致幂等签名误判。
 * 数组顺序保留（混杂因素/任务顺序本身有语义）。
 */
export function stableStringify(value: unknown): string {
  if (value === undefined) return 'null'
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(',')}]`
  const record = value as Record<string, unknown>
  const keys = Object.keys(record).sort()
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`).join(',')}}`
}
