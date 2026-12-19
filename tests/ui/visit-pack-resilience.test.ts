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

  it('导出 POST 5xx 不透出服务端原文（如 boom），给可读错误与重试/转人工/返回', () => {
    expect(PAGE).toContain('if (res.status >= 500)')
    expect(PAGE).toContain('导出没成功，可以重试；也可以转人工，我们帮你整理。')
    // 不再承诺已生成工单，避免文案里有入口但页面无链接的死链
    expect(PAGE).not.toContain('也可以去人工服务单')
    expect(PAGE).toContain('重试导出')
    expect(PAGE).toContain("href=\"/handoff\"")
    expect(PAGE).toContain('返回首页')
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

  it('打印版不输出顶栏返回链接', () => {
    // 统一 AppBar 后，返回「首页」在顶栏内；整段顶栏标 no-print，打印时隐藏
    const appBarAt = PAGE.indexOf('<AppBar')
    expect(appBarAt).toBeGreaterThan(-1)
    const wrapperAt = PAGE.lastIndexOf('<div className="no-print">', appBarAt)
    expect(wrapperAt).toBeGreaterThan(-1)
    const appBarTag = PAGE.slice(appBarAt, PAGE.indexOf('/>', appBarAt))
    expect(appBarTag).toContain('backHref="/"')
    expect(appBarTag).toContain('backLabel="首页"')
    expect(PAGE.slice(wrapperAt, appBarAt)).toContain('no-print')
  })
})
