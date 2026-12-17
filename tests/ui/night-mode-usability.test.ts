/**
 * 夜间模式可用性修复（PG-13 / AA-3 / AC-27）。
 *
 * 锁定：夜间「我能做什么 / 看看你能做什么」打开页内面板、会话管理不出死链；
 * 夜间问候不落 AR-03；「就医」出口给 SA-6 + 120/转人工 而不进澄清；
 * 「换个说法」不再重发同一句；夜间 ≤3 句 + 两出口保持不变。
 */

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { emptyChatSession, runChatTurn } from '@/lib/agent/chat-turn'
import { buildNightView } from '@/lib/scenarios/night-view'
import { NIGHT_EXITS, answerAtNight } from '@/lib/scenarios/aa3-night'
import { NIGHT_GREETING_TEXT } from '@/lib/chat/night-greeting'
import { resolveExitAction } from '@/lib/chat/pb3'
import { NightEntries, NIGHT_ENTRY_ITEMS } from '@/components/NightEntries'

const CHAT_SRC = readFileSync(join(process.cwd(), 'src/app/chat/page.tsx'), 'utf8')
const NIGHT_SRC = readFileSync(join(process.cwd(), 'src/app/night/page.tsx'), 'utf8')
const NIGHT_AT = new Date(2026, 2, 11, 23, 30, 0)

function renderEntries(open: boolean, extra: Record<string, unknown> = {}): string {
  return renderToStaticMarkup(
    createElement(NightEntries, {
      open,
      panelId: 'night-panel-test',
      onToggle: () => {},
      onSelect: () => {},
      ...extra,
    }),
  )
}

describe('夜间入口：页内面板，无死链', () => {
  it('收起态只有触发按钮，带 aria-expanded，不指向白天页面', () => {
    const out = renderEntries(false)
    expect(out).toContain('我能做什么')
    expect(out).toContain('aria-expanded="false"')
    expect(out).toContain('aria-controls="night-panel-test"')
    expect(out).toContain('min-h-touch')
    expect(out).not.toContain('href=')
    expect(out).not.toContain('/capabilities')
    expect(out).not.toContain('/sessions')
  })

  it('展开后只列夜间可用三项，报告项为不可用说明', () => {
    const out = renderEntries(true)
    for (const item of NIGHT_ENTRY_ITEMS) expect(out).toContain(item.label)
    expect(out).toContain('明早 6 点后在首页看晨间摘要')
    expect(out).toContain('disabled')
    expect(out).toContain('示例数据，待审核')
    expect(out).not.toContain('href=')
    expect(out).toContain('min-h-touch')
  })

  it('对话页夜间接页内面板，会话管理只在白天出现', () => {
    expect(CHAT_SRC).toContain('<NightEntries')
    expect(CHAT_SRC).toContain('{nightMode ? (')
    expect(CHAT_SRC).toContain('nightPanelOpen')
    const nightAt = CHAT_SRC.indexOf('{nightMode ? (')
    const dayAt = CHAT_SRC.indexOf(') : (', nightAt)
    expect(dayAt).toBeGreaterThan(nightAt)
    // 夜间分支里不出现白天页面链接
    const nightBlock = CHAT_SRC.slice(nightAt, dayAt)
    expect(nightBlock).not.toContain('/capabilities')
    expect(nightBlock).not.toContain('/sessions')
    const dayBlock = CHAT_SRC.slice(dayAt, dayAt + 400)
    expect(dayBlock).toContain('/capabilities')
    expect(dayBlock).toContain('/sessions')
    // 夜间空态按钮改为打开面板，不是跳转
    expect(CHAT_SRC).toContain("label: '看看你能做什么', onClick: () => setNightPanelOpen(true)")
  })
})

describe('夜间问候不落 AR-03', () => {
  it('夜间页：你好 → 一句问候 + 引导，规则号不含 AR-03', () => {
    const view = buildNightView({ text: '你好', at: NIGHT_AT })
    expect(view.ruleIds).not.toContain('AR-03')
    expect(view.text).toContain('你好')
    expect(view.text).toContain('不舒服')
    expect(view.text).not.toContain('今晚答不上来')
    expect(view.exits).toContain('转人工')
    expect(view.exits.length).toBeLessThanOrEqual(2)
  })

  it('对话页夜间：你好 → 问候文案，不落 AR-03', () => {
    const out = runChatTurn({ text: '你好', at: NIGHT_AT, session: emptyChatSession() })
    expect(out.ruleIds).not.toContain('AR-03')
    expect(out.text).toContain(NIGHT_GREETING_TEXT.slice(0, 8))
    expect(out.text).not.toContain('今晚答不上来')
    expect(out.placeholderCopy).toBe(true)
  })
})

describe('「就医」出口走语义动作', () => {
  it('就医 / 就医指引 → medical_advice，不当聊天文本', () => {
    expect(resolveExitAction('就医')).toBe('medical_advice')
    expect(resolveExitAction('就医指引')).toBe('medical_advice')
    expect(resolveExitAction('就医路径')).toBe('medical_advice')
    expect(CHAT_SRC).toContain("type: 'medical_advice'")
  })

  it('动作返回 SA-6 固定提示 + 120/转人工，不进澄清', () => {
    const out = runChatTurn({
      text: '就医',
      at: NIGHT_AT,
      session: emptyChatSession(),
      action: { type: 'medical_advice' },
    })
    expect(out.text).toContain('120')
    expect(out.text).toContain('急诊')
    expect(out.exits).toEqual(['拨打 120', '转人工'])
    expect(out.clarify).toBeNull()
    expect(out.requiresHandoff).toBe(true)
  })
})

describe('「换个说法」不再产生重复回答', () => {
  it('对话页改成聚焦/回填输入，不再直接重发上一问', () => {
    expect(CHAT_SRC).not.toContain('void send(turns.slice(0, i)')
    expect(CHAT_SRC).toContain('function rephrase')
    expect(CHAT_SRC).toContain('setRephraseHint')
    expect(CHAT_SRC).toContain('inputRef.current?.focus()')
    expect(CHAT_SRC).toContain('换个说法再发一次')
  })

  it('夜间页保持聚焦 + 回填，不发请求', () => {
    expect(NIGHT_SRC).toContain('inputRef.current?.focus()')
    expect(NIGHT_SRC).toMatch(/function rephrase\(\)[\s\S]{0,200}setInput\(lastQuestion\)/)
  })
})

describe('夜间约束不变', () => {
  it('仍是最多 3 句 + 两个出口', () => {
    expect(NIGHT_EXITS).toEqual(['换个说法', '转人工'])
    const view = buildNightView({ text: '漏气', at: NIGHT_AT })
    expect(view.exits).toHaveLength(2)
    const answer = answerAtNight({ text: '漏气', at: NIGHT_AT })
    expect(answer.sentences).toBeLessThanOrEqual(3)
  })

  it('问候也不引入第三个出口', () => {
    const view = buildNightView({ text: '在吗', at: NIGHT_AT })
    expect(view.exits.length).toBeLessThanOrEqual(2)
  })
})
