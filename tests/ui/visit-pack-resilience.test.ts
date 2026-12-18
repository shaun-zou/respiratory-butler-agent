/**
 * 复诊材料页 5xx 不崩整页（PG-15）。
 *
 * GET 失败或返回体缺 sections 时，页面必须给可读错误 + 重试 + 返回出口，
 * 不能把空对象塞进状态后在渲染期读 sections 抛错。
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

function src(path: string): string {
  return readFileSync(join(process.cwd(), path), 'utf8')
}

const PAGE = src('src/app/reports/visit-pack/page.tsx')

describe('复诊材料页错误边界与空值保护', () => {
  it('先按 HTTP 状态与 pack.sections 校验，再进入渲染', () => {
    expect(PAGE).toContain('parseVisitPackPreview(res.status, body)')
    expect(PAGE).toContain('res.json().catch(() => null)')
  })

  it('渲染期读 sections 做空值保护', () => {
    expect(PAGE).toContain('state?.pack?.sections.flatMap')
    expect(PAGE).not.toContain('state?.pack.sections')
  })

  it('错误态给重试与返回首页两个出口', () => {
    expect(PAGE).toContain("action={{ label: '重试', onClick: () => setReloadKey((k) => k + 1) }}")
    expect(PAGE).toContain("secondaryAction={{ label: '返回首页', href: '/' }}")
    expect(PAGE).toContain('转人工服务')
  })

  it('加载态用骨架，不出现「加载中…」纯文本', () => {
    expect(PAGE).toContain('animate-pulse')
    expect(PAGE).not.toContain('加载中…')
  })

  it('路由级错误边界存在，并提供重试与返回', () => {
    const file = 'src/app/reports/visit-pack/error.tsx'
    expect(existsSync(join(process.cwd(), file))).toBe(true)
    const boundary = src(file)
    expect(boundary).toContain("'use client'")
    expect(boundary).toContain('reset')
    expect(boundary).toContain("label: '重试'")
    expect(boundary).toContain("label: '返回首页', href: '/'")
  })
})
