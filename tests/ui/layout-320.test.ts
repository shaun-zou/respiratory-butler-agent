/**
 * 320px 宽 + 1.5 倍字号不横向溢出（AC-20 / §8.2）。
 *
 * 重点页面：/capabilities、/chat、/night。
 * 约束：可伸缩输入行用 min-w-0 + flex-1，按钮 shrink-0，成组元素可换行，不用固定宽度。
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { checkA11y } from '@/lib/acceptance/a11y'

function src(path: string): string {
  return readFileSync(join(process.cwd(), path), 'utf8')
}

const CHAT = src('src/app/chat/page.tsx')
const NIGHT = src('src/app/night/page.tsx')
const CAPABILITIES = src('src/app/capabilities/page.tsx')

/** 取出文件中的 <input …> 标签 */
function inputTags(source: string): string[] {
  return source.match(/<input\b[\s\S]*?>/g) ?? []
}

describe('320 宽 + 1.5 倍字号：输入行可伸缩', () => {
  it('对话页输入框 min-w-0 + 可换行表单，发送按钮不被挤出屏幕', () => {
    expect(CHAT).toContain('mt-3 flex flex-wrap gap-2')
    const inputs = inputTags(CHAT)
    expect(inputs.length).toBeGreaterThan(0)
    for (const tag of inputs) {
      if (/\bflex-1\b/.test(tag)) expect(tag).toContain('min-w-0')
    }
    expect(CHAT).toContain('min-h-input shrink-0 rounded-control bg-brand-700')
  })

  it('夜间页输入行同样可伸缩，发送按钮固定触控宽度', () => {
    expect(NIGHT).toContain('mt-auto flex flex-wrap gap-2')
    for (const tag of inputTags(NIGHT)) {
      if (/\bflex-1\b/.test(tag)) expect(tag).toContain('min-w-0')
    }
    expect(NIGHT).toContain('min-h-input shrink-0 rounded-control bg-brand-700')
  })

  it('对话与夜间输入区统一 56pt（min-h-input）', () => {
    expect(CHAT).toContain('className="min-h-input min-w-0 flex-1 rounded-control')
    expect(NIGHT).toContain('className="min-h-input min-w-0 flex-1 rounded-control')
  })

  it('对话气泡允许断词，长文本不撑破 320 宽度', () => {
    expect(CHAT).toContain('min-w-0 max-w-[80%] break-words')
    expect(CHAT).toContain('whitespace-pre-line break-words')
  })
})

describe('320 宽 + 1.5 倍字号：顶栏与卡片换行', () => {
  it('功能说明页顶栏统一 AppBar，标题可断词且不自造顶栏', () => {
    expect(CAPABILITIES).toContain('<AppBar')
    expect(CAPABILITIES).not.toContain('<header')
    // 返回/首页/对话动作由 AppBar 统一提供 44pt 触控区与可换行标题
    expect(src('src/components/AppBar.tsx')).toContain('w-full break-words')
    expect(src('src/components/AppBar.tsx')).toContain('flex-col')
    expect(src('src/components/AppBar.tsx')).toContain('max-h-[96px]')
    const appBar = src('src/components/AppBar.tsx')
    expect(appBar).toContain('min-h-touch min-w-touch')
    // 标题与右侧动作不设固定宽度，320 宽下由标题断词吸收
    expect(CAPABILITIES).not.toContain('inline-flex min-h-touch shrink-0 items-center')
  })

  it('功能说明卡片标题与状态徽标可换行，正文可断词', () => {
    expect(CAPABILITIES).toContain('flex flex-wrap items-start justify-between gap-2')
    expect(CAPABILITIES).toContain('min-w-0 flex-1')
    expect(CAPABILITIES).toContain('break-words text-meta text-ink-600')
  })

  it('状态徽标可换行：长状态文案（夜数 + 日期）不能 shrink-0 顶出视口', () => {
    expect(CAPABILITIES).toContain('min-w-0 max-w-full break-words rounded-full px-2 py-1')
    expect(CAPABILITIES).not.toContain('shrink-0 rounded-full px-2 py-1')
  })

  it('三个页面都不使用固定像素宽度', () => {
    for (const [name, text] of [
      ['chat', CHAT],
      ['night', NIGHT],
      ['capabilities', CAPABILITIES],
    ] as const) {
      expect(text, `${name} 用了固定宽度`).not.toMatch(/\b(?:w|min-w|max-w)-\[\d+px\]/)
    }
  })

  it('静态检查门禁覆盖可伸缩输入行（flex-1 必须 min-w-0）', () => {
    const result = checkA11y()
    expect(result.layoutOk).toBe(true)
    expect(result.problems.filter((p) => p.includes('min-w-0'))).toHaveLength(0)
  })
})
