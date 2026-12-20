/**
 * E1 视觉 token 收口（UI-优化方案 §3.1/§3.4）。
 *
 * 三条约束：圆角只保留 3 档（卡片 10px / 控件 8px / 胶囊 9999px）；
 * 卡片取消阴影改 hairline（令牌保留兼容）；ink-500 只用于装饰/禁用，可读信息用 ink-600 及以上。
 */

import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC = join(process.cwd(), 'src')
const css = readFileSync(join(SRC, 'app/globals.css'), 'utf8')

/** 收集 src 下全部 tsx（页面与组件） */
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

describe('圆角 3 档（§3.4）', () => {
  it('令牌为卡片 0.625rem / 控件 0.5rem / 胶囊 9999px', () => {
    expect(css).toContain('--radius-card: 0.625rem')
    expect(css).toContain('--radius-control: 0.5rem')
    expect(css).toContain('--radius-pill: 9999px')
  })

  it('页面与组件不再出现一次性的 rounded / rounded-lg / rounded-sm', () => {
    // 只允许 rounded-card / rounded-control / rounded-full 三档
    const stray = FILES.filter(({ text }) => /(?<![\w-])rounded(-lg|-sm)?(?![\w-])/.test(text))
    expect(stray.map((f) => f.path)).toEqual([])
  })
})

describe('卡片阴影（§3.4）', () => {
  it('shadow-card 令牌保留兼容，但页面与组件不再使用', () => {
    expect(css).toContain('--shadow-card')
    const users = FILES.filter(({ text }) => text.includes('shadow-card'))
    expect(users.map((f) => f.path)).toEqual([])
  })
})

describe('ink-500 语义（§3.1）', () => {
  it('ink-500 只出现在对话历史的只读出口，其余可读信息不用 ink-500', () => {
    const users = FILES.filter(({ text }) => text.includes('text-ink-500'))
    expect(users.map((f) => f.path)).toEqual(['src/app/chat/page.tsx'])
  })

  it('对话页只在只读历史出口使用 ink-500，可点出口保持 ink-700', () => {
    const chat = FILES.find((f) => f.path === 'src/app/chat/page.tsx')!.text
    const readonly = chat.slice(chat.indexOf('function renderExitReadonly'), chat.indexOf('function renderExit('))
    expect(readonly).toContain('text-ink-500')
    expect(chat.replace(readonly, '')).not.toContain('text-ink-500')
  })

  it('区块标题不再用 ink-500/600 的弱化颜色', () => {
    const weakHeadings = FILES.filter(({ text }) =>
      /<h2[^>]*className="[^"]*text-ink-(500|600)/.test(text),
    )
    expect(weakHeadings.map((f) => f.path)).toEqual([])
  })
})
