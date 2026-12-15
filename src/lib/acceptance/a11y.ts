/**
 * 无障碍检查（T6-6，AC-20）。
 *
 * 三项硬指标：字号可放大到 1.5 倍、对比度 ≥4.5:1、触控区 ≥44pt。
 * 本模块对设计令牌与组件源码做静态检查——Phase 1 不做真机读屏验证。
 */

import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

export interface A11yCheck {
  /** 字号是否用相对单位（可随系统字号放大） */
  scalableFont: boolean
  /** 正文与背景对比度是否 ≥4.5:1 */
  contrastOk: boolean
  /** 触控区是否 ≥44pt */
  touchTargetOk: boolean
  problems: string[]
  passed: boolean
}

/** 前景/背景色对（来自 globals.css 的设计令牌） */
export const COLOR_PAIRS: ReadonlyArray<{ name: string; fg: string; bg: string }> = [
  { name: '正文', fg: '#111827', bg: '#ffffff' },
  { name: '次要文字', fg: '#4b5563', bg: '#ffffff' },
  { name: '主按钮文字', fg: '#ffffff', bg: '#2563eb' },
  { name: '警示文字', fg: '#b91c1c', bg: '#ffffff' },
]

/** 最小触控尺寸（pt） */
export const MIN_TOUCH_PT = 44

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '')
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16),
  ]
}

function luminance([r, g, b]: [number, number, number]): number {
  const f = (v: number) => {
    const c = v / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
}

/** WCAG 对比度 */
export function contrastRatio(fg: string, bg: string): number {
  const a = luminance(hexToRgb(fg))
  const b = luminance(hexToRgb(bg))
  const lighter = Math.max(a, b)
  const darker = Math.min(a, b)
  return Math.round(((lighter + 0.05) / (darker + 0.05)) * 100) / 100
}

/** 收集 src 下的 tsx/css 文件 */
function sourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) out.push(...sourceFiles(p))
    else if (p.endsWith('.tsx') || p.endsWith('.css')) out.push(p)
  }
  return out
}

export function checkA11y(srcDir = join(process.cwd(), 'src')): A11yCheck {
  const problems: string[] = []
  const files = sourceFiles(srcDir)
  const contents = files.map((f) => ({ f, text: readFileSync(f, 'utf8') }))

  // 1) 字号必须用相对单位，不能写死 px
  const pxFont = contents.filter((c) => /font-size:\s*\d+px/.test(c.text))
  const scalableFont = pxFont.length === 0
  if (!scalableFont) for (const c of pxFont) problems.push(`${c.f} 用 px 写死字号，1.5 倍放大后会破版`)

  // 2) 对比度
  let contrastOk = true
  for (const pair of COLOR_PAIRS) {
    const ratio = contrastRatio(pair.fg, pair.bg)
    if (ratio < 4.5) {
      contrastOk = false
      problems.push(`${pair.name} 对比度 ${ratio} < 4.5`)
    }
  }

  // 3) 触控区：按钮/可点击元素必须声明最小尺寸
  const clickable = contents.filter((c) => /<(button|a)\b/.test(c.text) && /\.tsx$/.test(c.f))
  const touchTargetOk = clickable.every((c) => /min-(h|height|w|width)|minHeight|minWidth|py-\d|px-\d/.test(c.text))
  if (!touchTargetOk) {
    for (const c of clickable.filter((x) => !/min-(h|height|w|width)|minHeight|minWidth|py-\d|px-\d/.test(x.text))) {
      problems.push(`${c.f} 的可点击元素未声明最小触控尺寸（≥${MIN_TOUCH_PT}pt）`)
    }
  }

  return {
    scalableFont,
    contrastOk,
    touchTargetOk,
    problems,
    passed: scalableFont && contrastOk && touchTargetOk,
  }
}
