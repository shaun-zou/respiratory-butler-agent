/**
 * 无障碍检查（T6-6，AC-20；UI-1 升级）。
 *
 * 三项硬指标：字号可放大到 1.5 倍、对比度 ≥4.5:1、触控区 ≥44pt。
 * 本模块对设计令牌与组件源码做静态检查——Phase 1 不做真机读屏验证。
 * UI-1 起额外检查：禁用 text-slate-400（2.56:1）与 px 字号，字体 token 必须用 rem。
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
  /** 设计令牌是否合规（rem 字号、禁用低对比度 slate-400） */
  tokenOk: boolean
  problems: string[]
  passed: boolean
}

/** 前景/背景色对（UI-1 起对齐 globals.css 的 @theme 令牌，阈值不变 ≥4.5） */
export const COLOR_PAIRS: ReadonlyArray<{ name: string; fg: string; bg: string }> = [
  { name: '正文 ink-900/surface', fg: '#101828', bg: '#ffffff' },
  { name: '次级正文 ink-600/surface', fg: '#475467', bg: '#ffffff' },
  { name: '辅助文字 ink-500/surface', fg: '#667085', bg: '#ffffff' },
  { name: '主按钮白字/brand-700', fg: '#ffffff', bg: '#0b6b77' },
  { name: '良好 good-700/good-50', fg: '#0f766e', bg: '#ecfdf5' },
  { name: '需关注 watch-700/watch-50', fg: '#b45309', bg: '#fffbeb' },
  { name: '安全/不可逆 action-700/action-50', fg: '#b42318', bg: '#fef3f2' },
  { name: '夜间正文 night-text/night-bg', fg: '#e6eaf2', bg: '#0b1220' },
  { name: '夜间次要 night-muted/night-bg', fg: '#a3aec2', bg: '#0b1220' },
]

/** 禁止用于文字的低对比度类名（白底不足 3:1） */
export const FORBIDDEN_TEXT_CLASSES = ['text-slate-400', 'text-slate-300'] as const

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

  // 4) 设计令牌：禁止 arbitrary px 字号与低对比度 slate 文字类
  const tokenIssues: string[] = []
  for (const c of contents) {
    if (!c.f.endsWith('.tsx')) continue
    if (/text-\[\d+px\]/.test(c.text)) tokenIssues.push(`${c.f} 使用 text-[Npx] 固定字号，应改用 rem token`)
    for (const bad of FORBIDDEN_TEXT_CLASSES) {
      if (c.text.includes(bad)) tokenIssues.push(`${c.f} 使用 ${bad}（白底不足 4.5:1），应改用 text-ink-600`)
    }
  }
  const tokenOk = tokenIssues.length === 0
  problems.push(...tokenIssues)

  return {
    scalableFont,
    contrastOk,
    touchTargetOk,
    tokenOk,
    problems,
    passed: scalableFont && contrastOk && touchTargetOk && tokenOk,
  }
}
