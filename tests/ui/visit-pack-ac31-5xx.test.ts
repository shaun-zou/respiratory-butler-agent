/**
 * PC-1 #2：复诊材料 AC-31 与导出 5xx/慢网兜底。
 *
 * 关注点：
 * - 5xx 不再出现「可去人工服务单」但无入口的死链；重试/转人工/返回都可达；
 * - 12s 超时仍保留，并复用同一组出口；
 * - PB-1/2 用「复诊材料」、PB-3 用「就诊材料」，文案只走 visit-copy；
 * - 敏感字段与身份默认不勾选、身份默认脱敏（行为由场景测试覆盖，这里锁页面接线）。
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { visitCopy } from '@/lib/copy/visit-copy'
import { SENSITIVE_FIELDS } from '@/lib/scenarios/visit-pack'
import { SLOW_LOAD_MS } from '@/lib/ui/fetch'

function src(path: string): string {
  return readFileSync(join(process.cwd(), path), 'utf8')
}

const PAGE = src('src/app/reports/visit-pack/page.tsx')

describe('导出 POST 5xx 兜底 · 0 死链', () => {
  it('5xx 只给可读说明，不承诺已生成工单', () => {
    expect(PAGE).toContain('if (res.status >= 500)')
    expect(PAGE).toContain('导出没成功，可以重试；也可以转人工，我们帮你整理。')
    expect(PAGE).not.toContain('也可以去人工服务单')
  })

  it('失败块提供重试、转人工、返回首页三个 44pt 出口', () => {
    const block = PAGE.slice(PAGE.indexOf('{exportIssue ?'), PAGE.indexOf('{failure ?'))
    expect(block).toContain('重试导出')
    expect(block).toContain('href="/handoff"')
    expect(block).toContain('返回首页')
    expect(block).toContain('lastFormat.current')
    expect(block.match(/min-h-touch/g)?.length).toBeGreaterThanOrEqual(3)
  })

  it('文案里出现的「人工服务单」都在可点链接内', () => {
    for (let i = PAGE.indexOf('人工服务单'); i > -1; i = PAGE.indexOf('人工服务单', i + 1)) {
      const around = PAGE.slice(Math.max(0, i - 260), i + 80)
      expect(around, '人工服务单必须是 /handoff 链接，不能是纯文案').toContain('href="/handoff"')
    }
  })

  it('12s 超时仍生效，超时也走同一失败块', () => {
    expect(SLOW_LOAD_MS).toBe(12000)
    expect(PAGE).toContain('new AbortController()')
    expect(PAGE).toContain('signal: controller.signal')
    expect(PAGE).toContain("导出等太久了，已停止等待。可以重试，也可以转人工。")
    expect(PAGE).toContain('isTimeoutError(e)')
    // 超时后不再递归发第二次请求，避免 12s 等成 24s
    expect(PAGE).not.toContain('exportPack(format, true)')
  })

  it('5xx 不把服务端原文透出给用户', () => {
    expect(PAGE).not.toContain('data.error ??')
    expect(PAGE).toContain("typeof data.error === 'string'")
  })
})

describe('AC-31 · 文案分支与默认脱敏', () => {
  it('PB-1/PB-2 用「复诊材料」，PB-3 用「就诊材料」', () => {
    expect(visitCopy('PB-1').pageTitle).toBe('复诊材料')
    expect(visitCopy('PB-2').pageTitle).toBe('复诊材料')
    expect(visitCopy('PB-3').pageTitle).toBe('就诊材料')
    expect(visitCopy('PB-3').printHeader).not.toContain('复诊')
    expect(visitCopy('PB-2').printHeader).toContain('复诊材料')
  })

  it('页面标题与打印抬头只读 visit-copy', () => {
    expect(PAGE).toContain('copy.pageTitle')
    expect(PAGE).toContain('copy.printHeader')
    expect(PAGE).toContain('copy.printButton')
  })

  it('敏感字段清单固定为体重/饮酒/情绪，身份默认不勾选', () => {
    expect([...SENSITIVE_FIELDS]).toEqual(['体重', '饮酒', '情绪'])
    expect(PAGE).toContain('sensitiveFields')
    expect(PAGE).toContain('默认不勾选')
    expect(PAGE).toContain('defaultSelectedFields')
    expect(PAGE).toContain('已脱敏')
  })
})
