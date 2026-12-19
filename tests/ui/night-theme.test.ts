/**
 * 夜间主题覆盖与夜间转人工精简版（AA-3 / FR-MON-12 / AC-27，§7.2）。
 *
 * 锁定：
 * - `.night-theme` 把整页内容区（气泡、依据、快捷卡、底部动作区、免责声明）换成夜间 token，
 *   不只改顶栏与状态条；
 * - /handoff 夜间态由服务端 APP_NOW 判定，页面套同一套夜间主题；
 * - 夜间非服务时段说明只出现一处；精简版保留 确认转人工 主行动 + 120/返回备选，
 *   删掉留言、回电、排队提示、建议动作等白天长内容。
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')
const CSS = SRC('src/app/globals.css')
const CHAT = SRC('src/app/chat/page.tsx')
const HANDOFF = SRC('src/app/handoff/page.tsx')
const HANDOFF_API = SRC('src/app/api/handoff/route.ts')

/** 夜间精简分支：从 `if (night) {` 到白天 return */
const nightStart = HANDOFF.indexOf('if (night) {')
const dayStart = HANDOFF.indexOf('return (\n    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-4 px-4 py-6">')
const NIGHT_BLOCK = HANDOFF.slice(nightStart, dayStart)
const DAY_BLOCK = HANDOFF.slice(dayStart)

describe('夜间主题覆盖整页内容区', () => {
  it('globals.css 定义 .night-theme，把日间工具类统一换成夜间 token', () => {
    expect(CSS).toContain('.night-theme {')
    expect(CSS).toContain('background-color: var(--color-night-bg)')
    // 卡片/气泡底
    expect(CSS).toMatch(/\.night-theme \.bg-surface,[\s\S]{0,200}background-color: var\(--color-night-surface\)/)
    // 正文与次要文字
    expect(CSS).toContain('.night-theme .text-ink-900')
    expect(CSS).toContain('.night-theme .text-ink-600')
    // 描边与输入区
    expect(CSS).toContain('.night-theme .border-line')
    expect(CSS).toMatch(/\.night-theme input,\n\.night-theme textarea,\n\.night-theme select/)
    // 滚动到边界不露白
    expect(CSS).toContain('.night-backdrop')
  })

  it('对话页整页套夜间主题，body 底色同步', () => {
    expect(CHAT).toContain("${nightMode ? ' night-theme' : ''}")
    expect(CHAT).toContain("document.body.classList.toggle('night-backdrop', nightMode)")
  })

  it('转人工页套同一套夜间主题', () => {
    expect(NIGHT_BLOCK).toContain('night-theme')
    expect(HANDOFF).toContain("document.body.classList.toggle('night-backdrop', night)")
  })
})

describe('夜间转人工：服务端判定 + 精简版式', () => {
  it('服务端按 APP_NOW 返回 night 标记与同一时段的服务器时段态', () => {
    expect(HANDOFF_API).toContain('const now = resolveNow()')
    expect(HANDOFF_API).toContain('serviceWindowState(now)')
    expect(HANDOFF_API).toContain('night: isMinimalMode(now)')
    expect(HANDOFF).toContain('if (d.night === true) setNight(true)')
  })

  it('非服务时段说明只出现一处（不再叠 SA-5 与独立提示条）', () => {
    expect(NIGHT_BLOCK.match(/disclaimerText\('SA-5'/g) ?? []).toHaveLength(1)
    expect(NIGHT_BLOCK).not.toContain('service.notice')
    expect(NIGHT_BLOCK).not.toContain('service.label')
    // 白天也不再重复第二条提示条
    expect(DAY_BLOCK).not.toContain('service.notice')
    expect(DAY_BLOCK.match(/disclaimerText\('SA-5'/g) ?? []).toHaveLength(1)
  })

  it('夜间非服务时段走三选一兜底，120/返回仍在', () => {
    expect(NIGHT_BLOCK).toContain('!service.canTransfer')
    expect(NIGHT_BLOCK).toContain('当前为非服务时段，可以先选一个，不用一直等')
    expect(NIGHT_BLOCK).toContain('提交留言')
    expect(NIGHT_BLOCK).toContain('登记回电')
    expect(NIGHT_BLOCK).toContain('查看自助材料')
    expect(NIGHT_BLOCK).toContain('tel:120')
    expect(NIGHT_BLOCK).toContain('拨打 120')
    expect(NIGHT_BLOCK).toContain('返回对话')
    expect(NIGHT_BLOCK).toContain('已带上近')
  })

  it('删掉白天才需要的冗长说明与操作', () => {
    for (const copy of [
      '排队提示',
      '建议动作',
      '查看已带过去的信息',
      '新建设备问题服务单',
      '新建数据问题服务单',
      '刷新状态',
      '24 小时未确认',
    ]) {
      expect(NIGHT_BLOCK, `夜间不应出现「${copy}」`).not.toContain(copy)
    }
  })

  it('白天版式保留完整操作（未被夜间精简误删）', () => {
    for (const copy of ['提交留言', '登记回电', '排队提示', '查看已带过去的信息', '刷新状态']) {
      expect(DAY_BLOCK, `白天应保留「${copy}」`).toContain(copy)
    }
  })
})
