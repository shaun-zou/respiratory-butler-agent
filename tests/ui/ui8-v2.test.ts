/**
 * UI v2 批次 A+B（AC-31 / AC-33 回归）。
 *
 * A：首页顶栏 emoji 换线性图标；首页与三态门按钮补按压态，保持 44pt，不动分流。
 * B：复诊材料统一 AppBar、复选框 20px、整行 44pt label、A4 预览骨架；不动文案/cohort/导出。
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Icon } from '@/components/Icon'

function src(path: string): string {
  return readFileSync(join(process.cwd(), path), 'utf8')
}

const HOME = src('src/app/page.tsx')
const GATE = HOME.slice(HOME.indexOf("entry.gate === 'gate' ?"), HOME.indexOf("entry.gate === 'pairing'"))
const VISIT = src('src/app/reports/visit-pack/page.tsx')
const CSS = src('src/app/globals.css')

describe('批次 A · 首页 gate 壳', () => {
  it('顶栏 emoji 换 1.5px 线性图标，保留 44pt 与 aria-label', () => {
    expect(HOME).not.toContain('🔔')
    expect(HOME).not.toContain('⚙')
    expect(HOME).toContain('<Icon name="bell" />')
    expect(HOME).toContain('<Icon name="gear" />')
    expect(HOME).toContain('aria-label="消息中心"')
    expect(HOME).toContain('aria-label="设置"')
    expect(HOME).toContain('min-h-touch min-w-touch')
  })

  it('三态门两个按钮都有按压态，且仍是 44pt', () => {
    expect(GATE).toContain('chooseHasDevice')
    expect(GATE).toContain('chooseNoDevice')
    expect(GATE).toContain('min-h-touch')
    expect(GATE).toContain('active:bg-brand-800')
    expect(GATE).toContain('active:bg-surface-2')
    expect(GATE).toContain('duration-[120ms]')
  })

  it('分流与持久化调用保持不变', () => {
    expect(HOME).toContain('resolveHomeEntry({')
    expect(HOME).toContain("writeChoiceCookie('has')")
    expect(HOME).toContain("persistCohortChoice('has')")
    expect(HOME).toContain("writeChoiceCookie('none')")
    expect(HOME).toContain("persistCohortChoice('none')")
  })

  it('焦点态仍由全局 2px 焦点环提供', () => {
    expect(CSS).toContain(':focus-visible')
    expect(CSS).toContain('outline: 2px solid var(--color-brand-700)')
    expect(CSS).toContain('outline-offset: 2px')
  })

  it('Icon 只做装饰：1.5px 描边、aria-hidden', () => {
    const out = renderToStaticMarkup(createElement(Icon, { name: 'bell' }))
    expect(out).toContain('stroke-width="1.5"')
    expect(out).toContain('aria-hidden="true"')
    expect(out).toContain('<svg')
    expect(out).not.toContain('🔔')
  })
})

describe('批次 B · 复诊材料 UI 前置', () => {
  it('统一 AppBar，不再自造 h1', () => {
    expect(VISIT).toContain('<AppBar')
    expect(VISIT).toContain('backHref="/"')
    expect(VISIT).toContain('backLabel="首页"')
    expect(VISIT).not.toContain('<h1')
  })

  it('复选框视觉 20px，整行 44pt label 仍可点', () => {
    expect(VISIT).toContain('h-5 w-5')
    expect(VISIT).not.toContain('h-4 w-4')
    expect(VISIT).toContain('flex min-h-touch cursor-pointer flex-wrap items-start')
    expect(VISIT).toContain('aria-label={`勾选 ${row.label}`}')
  })

  it('A4 预览骨架有屏幕态，打印隐藏', () => {
    expect(VISIT).toContain('A4 打印预览')
    expect(VISIT).toContain('A4 · 16mm · 黑白')
    expect(VISIT).toContain('max-w-[210mm]')
    expect(VISIT).toContain('no-print')
    expect(VISIT).toContain('打印时只保留已勾选字段')
  })

  it('打印链路与未勾选隐藏保留', () => {
    expect(VISIT).toContain('window.print()')
    expect(VISIT).toContain('print-only')
    expect(VISIT).toContain('print-hide')
    expect(VISIT).toContain('print-trend')
    expect(CSS).toContain('@page')
    expect(CSS).toContain('size: A4')
    expect(CSS).toContain('margin: 16mm')
  })

  it('文案分支、cohort 与导出逻辑未改', () => {
    expect(VISIT).toContain('copy.pageTitle')
    expect(VISIT).toContain('copy.printButton')
    expect(VISIT).toContain('defaultSelectedFields')
    expect(VISIT).toContain('simulateFailure')
    expect(VISIT).toContain('resolveCohort()')
  })
})
