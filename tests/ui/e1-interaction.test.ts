/**
 * E1-2 全站按压态与统一焦点环（UI-优化方案 §5.1）。
 *
 * 约束：按钮 / 链接 / 整行可点卡片的按压态只用 120ms 底色变化，不做位移或缩放；
 * 焦点环统一 2px brand-700 + 2px offset，夜间换 night-brand，禁止 outline: none。
 */

import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC = join(process.cwd(), 'src')
const css = readFileSync(join(SRC, 'app/globals.css'), 'utf8')

function tsxFiles(dir = SRC): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) out.push(...tsxFiles(p))
    else if (p.endsWith('.tsx')) out.push(p)
  }
  return out
}

const FILES = tsxFiles().map((p) => ({ path: relative(process.cwd(), p), text: readFileSync(p, 'utf8') }))

/** 取出标签结束位置（跳过引号与表达式内的 >） */
function findTagEnd(text: string, start: number): number {
  let depth = 0
  let quote: string | null = null
  for (let i = start; i < text.length; i += 1) {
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
    else if (ch === '>' && depth === 0) return i
  }
  return -1
}

/** 收集可交互元素开标签（button / a / Link / summary） */
function interactiveTags(text: string): string[] {
  const out: string[] = []
  const re = /<(button|a|Link|summary)\b/g
  let match: RegExpExecArray | null
  while ((match = re.exec(text)) !== null) {
    const end = findTagEnd(text, match.index)
    if (end < 0) break
    out.push(text.slice(match.index, end + 1))
    re.lastIndex = end + 1
  }
  return out
}

describe('按压态（§5.1）', () => {
  it('全站按钮 / 链接 / 整行入口都有 120ms 底色按压态', () => {
    const missing: string[] = []
    for (const { path, text } of FILES) {
      for (const tag of interactiveTags(text)) {
        // 动态 class（StateBlock 的 cls）在组件内已统一声明，按文件兜底校验
        if (/className=\{[a-zA-Z_$][\w$]*\}/.test(tag)) {
          if (!text.includes('active:bg-brand-800')) missing.push(`${path}: 动态 class 未声明按压态`)
          continue
        }
        if (!tag.includes('active:')) missing.push(`${path}: 可点元素缺 active:`)
        if (!tag.includes('transition-colors')) missing.push(`${path}: 可点元素缺 transition-colors`)
      }
    }
    expect(missing).toEqual([])
  })

  it('按压态只用底色变化，不做位移或缩放', () => {
    const moving = FILES.filter(({ text }) => /active:(scale-|translate-|rotate-)/.test(text))
    expect(moving.map((f) => f.path)).toEqual([])
  })
})

describe('焦点环（§5.1 / AC-20）', () => {
  it('全局焦点环保持 2px brand-700 + 2px offset', () => {
    expect(css).toContain(':focus-visible')
    expect(css).toContain('outline: 2px solid var(--color-brand-700)')
    expect(css).toContain('outline-offset: 2px')
  })

  it('夜间主题与夜间页改用 night-brand 焦点环', () => {
    expect(css).toContain('.night-theme :focus-visible')
    expect(css).toContain('main.bg-night-bg :focus-visible')
    expect(css).toMatch(/outline-color:\s*var\(--color-night-brand\)/)
  })

  it('没有任何页面关掉焦点轮廓', () => {
    const off = FILES.filter(({ text }) => /outline-none|outline:\s*none/.test(text))
    expect(off.map((f) => f.path)).toEqual([])
  })
})
