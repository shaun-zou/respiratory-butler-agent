/**
 * 无障碍与响应式检查（T6-6，AC-20；UI-1 建立、UI-7 扩展）。
 *
 * 硬指标：字号可放大到 1.5 倍、对比度 ≥4.5:1、触控区 ≥44pt；
 * UI-7 追加：打印版式（A4 / 16mm / 黑白可读）、布局禁用类（min-h-screen/truncate/whitespace-nowrap）。
 * 本模块只做静态检查——Phase 1 不做真机读屏验证，阈值不因扩展而降低。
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
  /** 打印版式是否就位（A4 / 16mm / 黑白可读） */
  printOk: boolean
  /** 是否禁用固定视口高、截断与不换行类（320 宽 + 1.5 倍字号不横向滚动） */
  layoutOk: boolean
  problems: string[]
  passed: boolean
}

/** 前景/背景色对（对齐 globals.css 的 @theme 令牌，阈值不变 ≥4.5） */
export const COLOR_PAIRS: ReadonlyArray<{ name: string; fg: string; bg: string }> = [
  { name: '正文 ink-900/surface', fg: '#101828', bg: '#ffffff' },
  { name: '正文 ink-900/canvas', fg: '#101828', bg: '#f6f7f9' },
  { name: '次级标题 ink-700/surface', fg: '#344054', bg: '#ffffff' },
  { name: '次级正文 ink-600/surface', fg: '#475467', bg: '#ffffff' },
  { name: '次级正文 ink-600/canvas', fg: '#475467', bg: '#f6f7f9' },
  { name: '辅助文字 ink-500/surface', fg: '#667085', bg: '#ffffff' },
  { name: '主按钮白字/brand-700', fg: '#ffffff', bg: '#0b6b77' },
  { name: '主按钮白字/brand-800', fg: '#ffffff', bg: '#07565f' },
  { name: '链接 brand-700/surface', fg: '#0b6b77', bg: '#ffffff' },
  { name: '良好 good-700/good-50', fg: '#0f766e', bg: '#ecfdf5' },
  { name: '良好 good-700/surface', fg: '#0f766e', bg: '#ffffff' },
  { name: '需关注 watch-700/watch-50', fg: '#b45309', bg: '#fffbeb' },
  { name: '需关注 watch-700/surface', fg: '#b45309', bg: '#ffffff' },
  { name: '安全/不可逆 action-700/action-50', fg: '#b42318', bg: '#fef3f2' },
  { name: '安全/不可逆 action-700/surface', fg: '#b42318', bg: '#ffffff' },
  { name: '夜间正文 night-text/night-bg', fg: '#e6eaf2', bg: '#0b1220' },
  { name: '夜间正文 night-text/night-surface', fg: '#e6eaf2', bg: '#131c2e' },
  { name: '夜间次要 night-muted/night-surface', fg: '#a3aec2', bg: '#131c2e' },
  { name: '夜间次要 night-muted/night-bg', fg: '#a3aec2', bg: '#0b1220' },
  { name: '夜间强调 night-brand/night-bg', fg: '#7dd3fc', bg: '#0b1220' },
  { name: '夜间强调 night-brand/night-surface', fg: '#7dd3fc', bg: '#131c2e' },
  { name: '夜间急症 night-danger/night-bg', fg: '#fca5a5', bg: '#0b1220' },
  { name: '夜间急症 night-danger/night-surface', fg: '#fca5a5', bg: '#131c2e' },
  { name: '急救按钮白字/action-700', fg: '#ffffff', bg: '#b42318' },
]

/** 禁止用于文字的低对比度类名（白底不足 3:1） */
export const FORBIDDEN_TEXT_CLASSES = ['text-slate-400', 'text-slate-300'] as const

/** 禁止的布局类：固定视口高与截断在不放大字号时就会破版（§8.2/§9.2） */
export const FORBIDDEN_LAYOUT_CLASSES = ['min-h-screen', 'truncate', 'whitespace-nowrap'] as const

/** 最小触控尺寸（pt） */
export const MIN_TOUCH_PT = 44

/** 满足最小触控高度的类：min-h-touch（44pt）或 min-h-input（56pt，输入区统一高度） */
const TOUCH_HEIGHT_CLASS = /(^|\s)min-h-(touch|input)(\s|$)/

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

/** 取出 @media print 块（打印版式允许 12px 字号，不参与 rem 检查） */
export function extractCssBlock(css: string, atRule: string): string | null {
  const start = css.indexOf(atRule)
  if (start < 0) return null
  const open = css.indexOf('{', start)
  if (open < 0) return null
  let depth = 0
  for (let i = open; i < css.length; i += 1) {
    if (css[i] === '{') depth += 1
    else if (css[i] === '}') {
      depth -= 1
      if (depth === 0) return css.slice(start, i + 1)
    }
  }
  return null
}

/** 取出文件中的可点击元素开标签（跳过属性里的箭头函数与字符串） */
function clickableTags(text: string): Array<{ tag: string; name: string; index: number }> {
  const out: Array<{ tag: string; name: string; index: number }> = []
  const re = /<(button|a|Link|summary)\b/g
  let match: RegExpExecArray | null
  while ((match = re.exec(text)) !== null) {
    const start = match.index
    let i = match.index
    let depth = 0
    let quote: string | null = null
    for (; i < text.length; i += 1) {
      const ch = text[i]
      if (quote !== null) {
        if (ch === quote && text[i - 1] !== '\\') quote = null
        continue
      }
      if (ch === '"' || ch === "'" || ch === '`') {
        quote = ch
        continue
      }
      if (ch === '{') depth += 1
      else if (ch === '}') depth -= 1
      else if (ch === '>' && depth === 0) break
    }
    out.push({ tag: text.slice(start, i + 1), name: match[1] ?? '', index: start })
    re.lastIndex = i + 1
  }
  return out
}

/** 取出表单控件开标签（input / select / textarea） */
function formTags(text: string): Array<{ tag: string; index: number }> {
  const out: Array<{ tag: string; index: number }> = []
  for (const tag of text.match(/<(input|select|textarea)\b[\s\S]*?>/g) ?? []) {
    out.push({ tag, index: text.indexOf(tag) })
  }
  return out
}

export function checkA11y(srcDir = join(process.cwd(), 'src')): A11yCheck {
  const problems: string[] = []
  const files = sourceFiles(srcDir)
  const contents = files.map((f) => ({ f, text: readFileSync(f, 'utf8') }))

  // 0) 打印版式：A4、16mm、黑白可读、交互元素不打印
  const css = contents.find((c) => c.f.endsWith('globals.css'))
  const printBlock = css ? extractCssBlock(css.text, '@media print') : null
  const pageBlock = css ? extractCssBlock(css.text, '@page') : null
  const printIssues: string[] = []
  if (!pageBlock) printIssues.push('缺少 @page 打印页面设置')
  if (!pageBlock?.includes('size: A4')) printIssues.push('@page 未指定 A4')
  if (!pageBlock?.includes('margin: 16mm')) printIssues.push('@page 未指定 16mm 页边距')
  if (!printBlock) printIssues.push('缺少 @media print 块')
  if (printBlock) {
    for (const rule of ['.no-print', '.print-only', 'background: #ffffff', 'color: #000000', 'font-size: 9pt']) {
      if (!printBlock.includes(rule)) printIssues.push(`@media print 缺少 ${rule}`)
    }
  }
  const printOk = printIssues.length === 0
  problems.push(...printIssues)

  // 1) 字号必须用相对单位（打印块除外：A4 固定 12px 是版式要求）
  const withoutPrint = contents.map((c) => ({
    f: c.f,
    text: printBlock && c.text.includes(printBlock) ? c.text.replace(printBlock, '') : c.text,
  }))
  const pxFont = withoutPrint.filter((c) => /font-size:\s*\d+px/.test(c.text))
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

  // 3) 触控区：每个可点击元素都必须声明 min-h-touch 令牌（≥44pt）
  const clickable = contents.filter((c) => /<(button|a|Link|summary)\b/.test(c.text) && /\.tsx$/.test(c.f))
  const touchIssues: string[] = []
  for (const c of clickable) {
    for (const { tag, name, index } of clickableTags(c.text)) {
      const literal = tag.match(/className="([^"]*)"/)
      if (literal) {
        const cls = literal[1] ?? ''
        if (!TOUCH_HEIGHT_CLASS.test(cls)) {
          touchIssues.push(`${c.f} 的可点击元素（${name}）未声明 min-h-touch（≥${MIN_TOUCH_PT}pt）`)
        }
        // 44×44：短文本（≤3 字）且没有左右内边距时，宽度会不足 44pt，必须显式 min-w-touch
        const label = (c.text.slice(index + tag.length).match(/^([^<{]*)/)?.[1] ?? '').trim()
        const hasPadding = /(^|\s)(px-[3-9]|p-[3-9])(\s|$)/.test(cls)
        if (label.length > 0 && label.length <= 3 && !hasPadding && !/(^|\s)min-w-touch(\s|$)/.test(cls)) {
          touchIssues.push(
            `${c.f} 的短文本可点元素「${label}」缺少 min-w-touch，实际点击宽度不足 ${MIN_TOUCH_PT}pt`,
          )
        }
      } else if (/className=\{/.test(tag)) {
        // 动态 class 表达式：要求文件内已声明 min-h-touch 令牌
        if (!c.text.includes('min-h-touch')) {
          touchIssues.push(`${c.f} 的可点击元素（${name}）未声明 min-h-touch（≥${MIN_TOUCH_PT}pt）`)
        }
      } else {
        touchIssues.push(`${c.f} 的可点击元素（${name}）没有 className，未声明 min-h-touch（≥${MIN_TOUCH_PT}pt）`)
      }
    }
  }

  // 3b) 表单控件：文本框/下拉必须有 min-h-touch；勾选框必须包在 min-h-touch 的整行 label 里
  for (const c of contents) {
    if (!c.f.endsWith('.tsx')) continue
    for (const { tag, index } of formTags(c.text)) {
      const literal = tag.match(/className="([^"]*)"/)
      const isCheck = /type="(checkbox|radio)"/.test(tag)
      if (isCheck) {
        const before = c.text.slice(0, index)
        const labelAt = before.lastIndexOf('<label')
        const labelTag =
          labelAt >= 0 ? before.slice(labelAt, before.indexOf('>', labelAt) + 1) : ''
        if (!/min-h-touch/.test(labelTag)) {
          touchIssues.push(`${c.f} 的勾选框没有包在 min-h-touch 的整行 label 里（≥${MIN_TOUCH_PT}pt）`)
        }
        continue
      }
      if (literal) {
        if (!TOUCH_HEIGHT_CLASS.test(literal[1] ?? '')) {
          touchIssues.push(`${c.f} 的输入/下拉控件未声明 min-h-touch（≥${MIN_TOUCH_PT}pt）`)
        }
      } else if (/className=\{/.test(tag)) {
        if (!c.text.includes('min-h-touch')) {
          touchIssues.push(`${c.f} 的输入/下拉控件未声明 min-h-touch（≥${MIN_TOUCH_PT}pt）`)
        }
      }
    }
  }
  const touchTargetOk = touchIssues.length === 0
  problems.push(...touchIssues)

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

  // 5) 布局：禁用固定视口高与截断类，避免 320 宽 + 1.5 倍字号横向滚动
  const layoutIssues: string[] = []
  for (const c of contents) {
    if (!c.f.endsWith('.tsx')) continue
    for (const bad of FORBIDDEN_LAYOUT_CLASSES) {
      if (c.text.includes(bad)) layoutIssues.push(`${c.f} 使用 ${bad}，1.5 倍字号或 320 宽会破版（改用 min-h-dvh / break-words）`)
    }
    // 可伸缩输入行必须 min-w-0：否则 320 宽 + 1.5 倍字号会把发送按钮挤出屏幕
    for (const tag of c.text.match(/<input\b[\s\S]*?>/g) ?? []) {
      if (/\bflex-1\b/.test(tag) && !/\bmin-w-0\b/.test(tag)) {
        layoutIssues.push(`${c.f} 的 flex-1 输入框缺少 min-w-0，320 宽会把发送按钮挤出屏幕`)
        break
      }
    }
  }
  const layoutOk = layoutIssues.length === 0
  problems.push(...layoutIssues)

  return {
    scalableFont,
    contrastOk,
    touchTargetOk,
    tokenOk,
    printOk,
    layoutOk,
    problems,
    passed: scalableFont && contrastOk && touchTargetOk && tokenOk && printOk && layoutOk,
  }
}
