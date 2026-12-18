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

  it('慢网 12s 超时：预览请求中止后给重试/返回/转人工，不停在骨架', () => {
    expect(PAGE).toContain("SLOW_LOAD_MS, SLOW_LOAD_NOTICE, isTimeoutError")
    expect(PAGE).toContain('const controller = new AbortController()')
    expect(PAGE).toContain('signal: controller.signal')
    expect(PAGE).toContain('isTimeoutError(e) ? SLOW_LOAD_NOTICE')
    expect(PAGE).toContain('clearTimeout(timer)')
  })

  it('导出 POST 5xx 不透出服务端原文（如 boom），给可读错误与重试/转人工', () => {
    expect(PAGE).toContain('if (res.status >= 500)')
    expect(PAGE).toContain('导出没成功，可以重试；也可以去人工服务单，我们帮你整理。')
    // 只透出业务校验文案（字符串），其余一律换成可读说明
    expect(PAGE).toContain('typeof data.error === \'string\'')
    // 导出请求同样有 12s 超时
    const exportFn = PAGE.slice(PAGE.indexOf('const exportPack'))
    expect(exportFn).toContain('signal: controller.signal')
  })

  it('打印页脚：样本数 / 最近上报 / 计算方式版本，且页面打印也显示版本', () => {
    expect(PAGE).toContain('pack.printFooter.samples')
    expect(PAGE).toContain('pack.printFooter.lastUpdate')
    expect(PAGE).toContain('pack.printFooter.ruleVersion')
    expect(PAGE).toContain('print-only border-t border-line pt-1')
  })

  it('打印版不输出「回首页」链接', () => {
    // 定位「回首页」这个 Link 的开标签，确认已标 no-print（打印时整段隐藏）
    const linkAt = PAGE.search(/<Link[^>]*no-print[^>]*>[\s\S]{0,40}回首页/)
    expect(linkAt).toBeGreaterThan(-1)
    const openTag = PAGE.slice(linkAt, PAGE.indexOf('>', linkAt) + 1)
    expect(openTag).toContain('no-print')
    expect(openTag).toContain('href="/"')
  })
})
