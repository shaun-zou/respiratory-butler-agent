/**
 * 首次打开三态门与自动分流（EX-01 / 决策 B-4a）。
 *
 * 演示环境用 cookie 持久化用户选择（SSR 可读，避免 localStorage 首屏闪烁）；
 * 生产应把选择落到 `users.cohort` 并结合真实设备绑定关系，这里不新造数据库字段。
 *
 * 优先级：显式 `?cohort` > cookie > 设备绑定 > 默认 PB-2。
 */

import { DEFAULT_COHORT, PB3_COHORT } from '@/lib/chat/pb3'
import type { Cohort } from '@/lib/tracking/events'

export const COHORT_COOKIE = 'rb_cohort'
export const COHORT_COOKIE_MAX_AGE = 60 * 60 * 24 * 365

/** 首次门的选择：有设备去配对 / 没有先了解 */
export type DeviceChoice = 'has' | 'none'
/** gate = 首次三态门；pairing = 已选「有」但未完成配对，继续引导 /setup */
export type HomeGate = 'gate' | 'pairing' | null
export type CohortSource = 'param' | 'cookie' | 'device' | 'default'

export interface HomeEntry {
  cohort: Cohort
  gate: HomeGate
  /** PB-3 与配对引导阶段隐藏设备相关「今夜待办」 */
  showTodos: boolean
  source: CohortSource
}

/**
 * 演示「强制首次开通」开关：
 * - 必须显式设置 `DEMO_FIRST_RUN=1`，且未声明 `APP_ENV=production`；
 * - 生产部署声明 APP_ENV=production 后，即使带 ?firstRun=1 也忽略。
 * Docker 演示可设置 DEMO_FIRST_RUN=1 后访问 /?firstRun=1。
 */
export function demoFirstRunEnabled(env: Record<string, string | undefined>): boolean {
  if (env.APP_ENV === 'production') return false
  return env.DEMO_FIRST_RUN === '1'
}

export function parseChoiceCookie(raw: string | null | undefined): DeviceChoice | null {
  return raw === 'has' || raw === 'none' ? raw : null
}

function isCohortParam(value: string | null): value is Cohort {
  return value === 'PB-1' || value === 'PB-2' || value === 'PB-3'
}

/** 设备绑定日期可用时：<90 天 PB-1，≥90 天或日期不可用 PB-2（不新造字段） */
export function cohortFromDeviceAge(ageDays: number | null): Cohort {
  return ageDays !== null && ageDays >= 0 && ageDays < 90 ? 'PB-1' : DEFAULT_COHORT
}

/**
 * 首页唯一分流口径。
 *
 * - 显式 cohort 参数优先（保留 ?cohort=PB-3 演示开关）；
 * - 演示流失 `?demo=lapse` 与显式 cohort 一样绕过三态门（仅非生产由调用方判定）；
 * - cookie 选「没有」→ PB-3；选「有」且未绑定 → 只引导 /setup，不显示 PB-3；
 * - 已绑定 → 按绑定日期分 PB-1/PB-2，拿不到日期默认 PB-2；
 * - 只有以上都没有（无明确 cohort/demo、无 cookie、无绑定）→ 首次三态门，不取数。
 */
export function resolveHomeEntry(input: {
  param: string | null
  cookie: string | null
  deviceBound: boolean
  deviceAgeDays: number | null
  /** 演示流失：?demo=lapse 直接进首页，避开首次三态门 */
  demoLapse?: boolean
  /** 演示强制首次开通：忽略 cookie、demo 与种子设备绑定 */
  forceFirstRun?: boolean
}): HomeEntry {
  if (input.forceFirstRun) {
    return { cohort: DEFAULT_COHORT, gate: 'gate', showTodos: false, source: 'default' }
  }

  if (isCohortParam(input.param)) {
    return {
      cohort: input.param,
      gate: null,
      showTodos: input.param !== PB3_COHORT,
      source: 'param',
    }
  }

  if (input.demoLapse) {
    return { cohort: DEFAULT_COHORT, gate: null, showTodos: true, source: 'default' }
  }

  const choice = parseChoiceCookie(input.cookie)
  if (choice === 'none') {
    return { cohort: PB3_COHORT, gate: null, showTodos: false, source: 'cookie' }
  }
  if (choice === 'has') {
    if (!input.deviceBound) {
      return { cohort: DEFAULT_COHORT, gate: 'pairing', showTodos: false, source: 'cookie' }
    }
    return {
      cohort: cohortFromDeviceAge(input.deviceAgeDays),
      gate: null,
      showTodos: true,
      source: 'device',
    }
  }

  if (input.deviceBound) {
    return {
      cohort: cohortFromDeviceAge(input.deviceAgeDays),
      gate: null,
      showTodos: true,
      source: 'device',
    }
  }

  return { cohort: DEFAULT_COHORT, gate: 'gate', showTodos: false, source: 'default' }
}

/** 写入首次选择；生产改为写 users.cohort + 设备绑定后清除该 cookie */
export function writeChoiceCookie(choice: DeviceChoice): void {
  if (typeof document === 'undefined') return
  document.cookie = `${COHORT_COOKIE}=${choice}; path=/; max-age=${COHORT_COOKIE_MAX_AGE}; samesite=lax`
}

/** 客户端读取首次选择；用于布局缓存导致的返回首页场景兜底 */
export function readChoiceCookie(): string | null {
  if (typeof document === 'undefined') return null
  const prefix = `${COHORT_COOKIE}=`
  const hit = document.cookie.split('; ').find((row) => row.startsWith(prefix))
  return hit ? decodeURIComponent(hit.slice(prefix.length)) : null
}
