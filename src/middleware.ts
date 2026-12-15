/**
 * 夜间路由守卫（UI-2）：统一在路由层做时段判断，不 scattered 到各页面。
 *
 * 时间来自 resolveNow()：默认系统时间，可用 APP_NOW 固定（测试与端到端）。
 * 只拦页面 GET；API 与静态资源放行，避免夜间接口不可用。
 */

import { NextResponse, type NextRequest } from 'next/server'
import { resolveNow } from '@/lib/ui/clock'
import { nightRedirectFor } from '@/lib/ui/night-guard'

export function middleware(request: NextRequest) {
  if (request.method !== 'GET') return NextResponse.next()

  const target = nightRedirectFor(request.nextUrl.pathname, resolveNow())
  if (!target) return NextResponse.next()

  return NextResponse.redirect(new URL(target, request.url))
}

export const config = {
  matcher: ['/((?!api|_next/static|_next/image|favicon.ico).*)'],
}
