/**
 * 日间首页夜间入口 + 夜间页/夜间面板按钮对比度（AC-20 / FR-MON-12）。
 *
 * 1) 白天首页不出现「夜间不舒服」，只有夜间时段才出现该入口；
 * 2) 夜间页与夜间面板所有按钮显式使用夜间 token 背景，禁止白底白字；
 * 3) 夜间前景/背景对全部 ≥4.5:1。
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { isMinimalMode } from '@/lib/rules/night-window'
import { COLOR_PAIRS, contrastRatio } from '@/lib/acceptance/a11y'

function src(path: string): string {
  return readFileSync(join(process.cwd(), path), 'utf8')
}

const HOME = src('src/app/page.tsx')
const NIGHT = src('src/app/night/page.tsx')
const ENTRIES = src('src/components/NightEntries.tsx')
const CHAT = src('src/app/chat/page.tsx')

function at(hour: number, minute = 0): Date {
  return new Date(2026, 11, 18, hour, minute, 0)
}

describe('日间首页不出现夜间入口', () => {
  it('白天判定为否，夜间时段为是', () => {
    expect(isMinimalMode(at(10))).toBe(false)
    expect(isMinimalMode(at(14, 30))).toBe(false)
    expect(isMinimalMode(at(23, 30))).toBe(true)
    expect(isMinimalMode(at(2))).toBe(true)
  })

  it('入口包在 nightNow 条件里，首屏按白天处理', () => {
    expect(HOME).toContain('const [nightNow, setNightNow] = useState(false)')
    expect(HOME).toContain('setNightNow(isMinimalMode(new Date()))')
    const block = HOME.slice(HOME.indexOf('{nightNow ? ('), HOME.indexOf('配对与自检'))
    expect(block).toContain('href="/night"')
    expect(block).toContain('夜间不舒服')
  })

  it('使用中纠错页同样不在白天露出夜间入口', () => {
    const using = src('src/app/using/page.tsx')
    const at = using.indexOf('白天不出现夜间入口')
    expect(at).toBeGreaterThan(0)
    const block = using.slice(at, at + 320)
    expect(block).toContain('href="/night"')
    expect(block).toContain('夜间不舒服')
  })

  it('/readiness 的夜间通道与首页同一门控', () => {
    const readiness = src('src/app/readiness/page.tsx')
    expect(readiness).toContain('const [nightNow, setNightNow] = useState(false)')
    expect(readiness).toContain('setNightNow(isMinimalMode(new Date()))')
    const at = readiness.indexOf('{nightNow ? (')
    expect(at).toBeGreaterThan(0)
    const block = readiness.slice(at, at + 400)
    expect(block).toContain('href="/night"')
    expect(block).toContain('夜间通道')
  })
})

describe('夜间页/面板按钮使用夜间 token，无白底白字', () => {
  it('夜间页根节点与正文用夜间背景/文字', () => {
    expect(NIGHT).toContain('bg-night-bg')
    expect(NIGHT).toContain('text-night-text')
    expect(NIGHT).toContain('text-night-muted')
  })

  it('出口按钮都有显式夜间背景，不再只描边', () => {
    // 重新描述 / 转人工 / 开始说 / 快捷提问 / 预览 / 输入框
    expect(NIGHT).toContain('border-night-line bg-night-surface px-4 text-sm text-night-text')
    expect(NIGHT).toContain('border-night-line bg-night-surface px-3 text-sm text-night-text')
    expect(NIGHT).toContain('placeholder:text-night-muted')
    // 唯一的浅色描边按钮留在「就医」浅色面板内（暗字浅底），其余出口都已换夜间 token
    const lightButtons = NIGHT.match(/border-line-strong px-4 text-sm text-ink-700/g) ?? []
    expect(lightButtons).toHaveLength(1)
    const panelAt = NIGHT.indexOf('night-medical-panel')
    expect(NIGHT.indexOf('border-line-strong px-4 text-sm text-ink-700')).toBeGreaterThan(panelAt)
    expect(ENTRIES).toContain('bg-night-surface')
    expect(ENTRIES).toContain('bg-night-bg')
    expect(ENTRIES).toContain('text-night-danger')
  })

  it('出问题的白底白字组合不再存在', () => {
    // 禁止夜间文字配浅色背景（bg-canvas/bg-surface/bg-white）
    const nightTextClasses = NIGHT.match(/[^"'`]*text-night-text[^"'`]*/g) ?? []
    for (const cls of nightTextClasses) {
      expect(cls).not.toMatch(/bg-(canvas|surface|white)\b/)
    }
    const entryClasses = ENTRIES.match(/[^"'`]*text-night-text[^"'`]*/g) ?? []
    for (const cls of entryClasses) {
      expect(cls).not.toMatch(/bg-(canvas|surface|white)\b/)
    }
  })

  it('夜间色对全部 ≥4.5:1', () => {
    const nightPairs = COLOR_PAIRS.filter((p) => p.name.startsWith('夜间') || p.name.startsWith('急救'))
    expect(nightPairs.length).toBeGreaterThanOrEqual(8)
    for (const pair of nightPairs) {
      expect(contrastRatio(pair.fg, pair.bg), pair.name).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('对话页白天入口链接也保持 44pt 点击区', () => {
    const hits = CHAT.match(/inline-flex min-h-touch items-center text-meta text-ink-600 underline/g) ?? []
    expect(hits).toHaveLength(2)
  })

  it('夜间页 SA-1 用夜间前景 token，对比度 ≥4.5:1', () => {
    const DISCLAIMER = src('src/components/Disclaimer.tsx')
    // 夜间变体：禁止继续用浅色 ink-600（在 night-bg 上只有 2.4:1 左右）
    expect(DISCLAIMER).toContain("tone?: 'light' | 'night'")
    expect(DISCLAIMER).toContain('text-night-muted')
    expect(NIGHT).toContain('<Disclaimer tone="night" text={disclaimerText(\'SA-1\')} />')
    // 门禁口径：夜间次要文字与夜间底色对必须达标
    const ratio = contrastRatio('#a3aec2', '#0b1220')
    expect(ratio).toBeGreaterThanOrEqual(4.5)
    expect(COLOR_PAIRS.some((p) => p.name === '夜间次要 night-muted/night-bg')).toBe(true)
  })
})
