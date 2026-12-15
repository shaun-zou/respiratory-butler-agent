/**
 * 夜间路由守卫（UI-2，设计规范 §4.5/D3，FR-MON-10）。
 *
 * 23:00–06:00 仅 PG-05 对话 / PG-13 夜间应答 / PG-18 转人工可达；
 * 其余页面 302 到 /chat 并带 night=1，由对话页插入一句系统说明，不弹窗。
 * 判定复用规则引擎既有的 isMinimalMode，不另立时段口径。
 */

import { isMinimalMode } from '@/lib/rules/night-window'

/** 夜间可达页面（含其子路由） */
export const NIGHT_ALLOWED_PATHS: readonly string[] = ['/chat', '/night', '/handoff']

/** 接口与静态资源不参与页面跳转 */
const PASSTHROUGH_PREFIXES: readonly string[] = [
  '/api',
  '/_next',
  '/favicon.ico',
  '/robots.txt',
  '/sitemap.xml',
]

/** 夜间不可达时的落点（带 night=1 以便对话页说明原因） */
export const NIGHT_FALLBACK_PATH = '/chat?night=1'

/** 去掉查询串、hash 与结尾斜杠；空串归一为根路径 */
export function normalizePathname(pathname: string): string {
  const bare = pathname.split('?')[0]?.split('#')[0] ?? '/'
  if (bare.length > 1 && bare.endsWith('/')) return bare.slice(0, -1)
  return bare === '' ? '/' : bare
}

function matches(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(`${prefix}/`)
}

/** 给定时刻下该路径是否可达（日间全部可达） */
export function isNightReachable(pathname: string, at: Date): boolean {
  if (!isMinimalMode(at)) return true
  const path = normalizePathname(pathname)
  if (PASSTHROUGH_PREFIXES.some((p) => matches(path, p))) return true
  return NIGHT_ALLOWED_PATHS.some((p) => matches(path, p))
}

/** 夜间不可达时返回跳转目标，可达返回 null */
export function nightRedirectFor(pathname: string, at: Date): string | null {
  return isNightReachable(pathname, at) ? null : NIGHT_FALLBACK_PATH
}

/** 夜间态判定（供页面/守卫复用，避免各自写 23/06） */
export function nightStateAt(at: Date): boolean {
  return isMinimalMode(at)
}
