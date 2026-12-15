/**
 * UI-2 夜间路由守卫（规范 §4.5/D3）。
 *
 * 时钟必须可注入：所有断言都用显式 Date 或 APP_NOW，不依赖运行时的真实时间。
 */

import { afterEach, describe, expect, it } from 'vitest'
import { NextRequest } from 'next/server'
import { middleware } from '@/middleware'
import { resolveNow, timeLabel } from '@/lib/ui/clock'
import {
  NIGHT_ALLOWED_PATHS,
  NIGHT_FALLBACK_PATH,
  isNightReachable,
  nightRedirectFor,
  normalizePathname,
} from '@/lib/ui/night-guard'

/** 本地时间构造，避免测试机时区影响 23:00/06:00 边界 */
function at(hour: number, minute = 0): Date {
  return new Date(2026, 2, 11, hour, minute, 0, 0)
}

afterEach(() => {
  delete process.env.APP_NOW
})

describe('normalizePathname', () => {
  it('去掉查询串、hash 与结尾斜杠', () => {
    expect(normalizePathname('/reports/?x=1')).toBe('/reports')
    expect(normalizePathname('/chat#top')).toBe('/chat')
    expect(normalizePathname('/')).toBe('/')
  })
})

describe('日间：全部可达', () => {
  it('12:00 任何页面都不跳转', () => {
    for (const path of ['/', '/reports', '/settings/profile', '/chat']) {
      expect(isNightReachable(path, at(12))).toBe(true)
      expect(nightRedirectFor(path, at(12))).toBeNull()
    }
  })

  it('22:59 仍是日间', () => {
    expect(nightRedirectFor('/reports', at(22, 59))).toBeNull()
  })
})

describe('夜间 23:00–06:00：仅 3 页可达', () => {
  it('23:00 起非白名单页面跳 dialogue', () => {
    expect(nightRedirectFor('/', at(23))).toBe(NIGHT_FALLBACK_PATH)
    expect(nightRedirectFor('/reports/morning', at(23))).toBe(NIGHT_FALLBACK_PATH)
    expect(nightRedirectFor('/settings/privacy', at(23, 30))).toBe(NIGHT_FALLBACK_PATH)
  })

  it('05:59 仍拦截，06:00 恢复', () => {
    expect(nightRedirectFor('/capabilities', at(5, 59))).toBe(NIGHT_FALLBACK_PATH)
    expect(nightRedirectFor('/capabilities', at(6))).toBeNull()
  })

  it('PG-05 / PG-13 / PG-18 全程可达（含子路径与查询串）', () => {
    expect([...NIGHT_ALLOWED_PATHS]).toEqual(['/chat', '/night', '/handoff'])
    for (const path of ['/chat', '/chat?sessionId=s1', '/night', '/handoff?ticket=T-1']) {
      expect(isNightReachable(path, at(2))).toBe(true)
      expect(nightRedirectFor(path, at(2))).toBeNull()
    }
  })

  it('接口与静态资源不被拦截', () => {
    expect(nightRedirectFor('/api/reports/morning', at(2))).toBeNull()
    expect(nightRedirectFor('/_next/static/chunk.js', at(2))).toBeNull()
    expect(nightRedirectFor('/favicon.ico', at(2))).toBeNull()
  })

  it('跳转目标带 night=1，供对话页插一句说明而不弹窗', () => {
    expect(NIGHT_FALLBACK_PATH).toBe('/chat?night=1')
  })
})

describe('可注入时钟', () => {
  it('APP_NOW 生效，非法值回落到系统时间', () => {
    process.env.APP_NOW = '2026-03-11T02:30:00'
    expect(resolveNow().getHours()).toBe(2)
    process.env.APP_NOW = '不是时间'
    const fixed = new Date(2026, 2, 11, 12, 0, 0)
    expect(resolveNow(undefined, fixed).getTime()).toBe(fixed.getTime())
  })

  it('timeLabel 补零', () => {
    expect(timeLabel(at(2, 5))).toBe('02:05')
    expect(timeLabel(at(23, 40))).toBe('23:40')
  })
})

describe('middleware 行为', () => {
  it('夜间访问首页 302 到 /chat?night=1', () => {
    process.env.APP_NOW = '2026-03-11T02:30:00'
    const res = middleware(new NextRequest('http://localhost:3000/reports'))
    expect(res.headers.get('location')).toBe('http://localhost:3000/chat?night=1')
  })

  it('夜间对话页放行', () => {
    process.env.APP_NOW = '2026-03-11T02:30:00'
    const res = middleware(new NextRequest('http://localhost:3000/chat'))
    expect(res.headers.get('location')).toBeNull()
  })

  it('日间首页放行', () => {
    process.env.APP_NOW = '2026-03-11T12:00:00'
    const res = middleware(new NextRequest('http://localhost:3000/reports'))
    expect(res.headers.get('location')).toBeNull()
  })

  it('非 GET 请求不拦截', () => {
    process.env.APP_NOW = '2026-03-11T02:30:00'
    const res = middleware(new NextRequest('http://localhost:3000/reports', { method: 'POST' }))
    expect(res.headers.get('location')).toBeNull()
  })
})
