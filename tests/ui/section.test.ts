/**
 * 分区标题层级（设计规范 §7.1/§8.2）。
 *
 * 标题统一用 heading 令牌（字号 + 字重 + 行高），可带一行 meta 说明；
 * 纵向排布 + min-w-0，320 宽与系统字号 1.5 倍时自动折行不溢出。
 */

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Section } from '@/components/cards'

const HOME = readFileSync(join(process.cwd(), 'src/app/page.tsx'), 'utf8')

function html(props: Parameters<typeof Section>[0]): string {
  return renderToStaticMarkup(createElement(Section, props))
}

describe('Section · 分区标题', () => {
  it('标题用 heading 令牌（1rem/600/1.4）+ ink-900，不是小号加粗', () => {
    const out = html({ title: '今夜待办', children: '内容' })
    expect(out).toContain('<h3')
    expect(out).toContain('text-heading')
    expect(out).toContain('text-ink-900')
    expect(out).not.toContain('text-body-sm font-medium text-ink-600')
  })

  it('可带一行说明，说明用 meta 令牌与标题分层', () => {
    const out = html({ title: '今夜待办', desc: '最多 3 条，按安全、时间、依从排序', children: '内容' })
    expect(out).toContain('今夜待办')
    expect(out).toContain('最多 3 条，按安全、时间、依从排序')
    expect(out).toContain('text-meta')
    // 标题与说明纵向排布，窄屏只换行不横向溢出
    expect(out).toContain('flex-col')
    expect(out).toContain('min-w-0')
  })

  it('不写死宽度、不使用不换行，320 宽 + 1.5 倍字号可折行', () => {
    const out = html({ title: '快捷提问', children: '内容' })
    expect(out).not.toContain('whitespace-nowrap')
    expect(out).not.toMatch(/w-\[\d/)
    expect(out).not.toMatch(/text-\[\d/)
  })

  it('首页既有分区标题全部走同一组件', () => {
    for (const title of ['今夜待办', '快捷提问', '能力入口', '最近戴机少了些']) {
      expect(HOME).toContain(`<Section title="${title}"`)
    }
  })
})
