/**
 * 人工服务页标题层级（PG-14 / AC-29 复验）。
 *
 * 页面标题是「人工服务」，动作仍叫「转人工」：
 * 标题与按钮重名会让用户分不清「这一页是什么」和「点了会做什么」。
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const PAGE = readFileSync(join(process.cwd(), 'src/app/handoff/page.tsx'), 'utf8')

describe('人工服务页：标题与动作不再重名', () => {
  it('AppBar 标题是「人工服务」，不把动作名当页面标题', () => {
    const appBar = PAGE.slice(PAGE.indexOf('<AppBar'), PAGE.indexOf('/>', PAGE.indexOf('<AppBar')))
    expect(appBar).toContain('人工服务')
    expect(appBar).not.toContain('转人工')
  })

  it('正文没有第二个「转人工」标题：服务单卡片标题为「人工服务单」', () => {
    expect(PAGE).toContain('<p className="text-sm font-medium">人工服务单</p>')
    // 主题标签（用户主动转人工等）下沉到说明行，不再当标题
    expect(PAGE).not.toContain('<p className="text-sm font-medium">{selected.topicLabel}')
    expect(PAGE).toContain('服务单 {selected.id} · {selected.topicLabel}')
  })

  it('动作按钮仍保留「转人工」', () => {
    expect(PAGE).toContain('确认并转人工')
  })

  it('返回与顶栏动作不重复页面标题', () => {
    expect(PAGE).toContain('backLabel="首页"')
    expect(PAGE).toContain('label="对话"')
    expect(PAGE).not.toContain('backLabel="人工服务"')
  })
})
