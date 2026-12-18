/**
 * 夜间模式可用性修复（PG-13 / AA-3 / AC-27）。
 *
 * 锁定：夜间「夜间可以做什么」打开页内面板、会话管理不出死链；
 * 夜间问候用定稿短答不落 AR-03；「就医」出口给 SA-6 + 120/转人工 而不进澄清；
 * 「重新描述」给五类现象词提示、不再重发同一句；夜间 3 句 / 两出口保持不变。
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
import { NightEntries } from '@/components/NightEntries'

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
    expect(out).toContain('夜间可以做什么')
    expect(out).toContain('aria-expanded="false"')
    expect(out).toContain('aria-controls="night-panel-test"')
    expect(out).toContain('min-h-touch')
    expect(out).not.toContain('href=')
    expect(out).not.toContain('/capabilities')
    expect(out).not.toContain('/sessions')
  })

  it('展开后是三件急事：两张可点卡 + 一条不可读信息行', () => {
    const out = renderEntries(true)
    expect(out).toContain('现在只保留三件最急的事；其他功能明早可用。')
    expect(out).toContain('说说哪里不舒服')
    expect(out).toContain('开始说')
    expect(out).toContain('转人工')
    expect(out).toContain('胸痛、明显气促、晕厥或意识不清，请立即拨打 120。')
    // 触发按钮 + 两张可点卡；报告是不可点信息行，不渲染按钮
    expect(out.match(/<button/g) ?? []).toHaveLength(3)
    expect(out).toContain('明早看报告')
    expect(out).toContain('明早 7 点后可在首页查看')
    expect(out).not.toContain('明早 6 点')
    expect(out).not.toContain('disabled')
    expect(out).not.toContain('知道了')
    expect(out).not.toContain('href=')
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
    // 夜间空态按钮改为输入引导（输入引导）：只聚焦输入 + 一句示例，不发消息、不开面板
    expect(CHAT_SRC).toContain("label: '直接说哪里不舒服', onClick: guideNightInput")
    expect(CHAT_SRC).not.toContain("label: '夜间可以做什么', onClick: () => setNightPanelOpen(true)")
  })

  it('夜间页也提供「夜间可以做什么」入口，转人工带 topic=night', () => {
    expect(NIGHT_SRC).toContain('<NightEntries')
    expect(NIGHT_SRC).toContain('night-entries-page')
    expect(NIGHT_SRC).toContain('topic=night')
  })
})

describe('夜间入口唯一：一次点击只开一个面板、只产生一次动作', () => {
  const ENTRIES_SRC = readFileSync(join(process.cwd(), 'src/components/NightEntries.tsx'), 'utf8')

  it('对话页只渲染一个 NightEntries，空态不再渲染第二份面板', () => {
    expect(CHAT_SRC.match(/<NightEntries/g) ?? []).toHaveLength(1)
    expect(CHAT_SRC).toContain('panelId="night-entries-header"')
    expect(CHAT_SRC).not.toContain('night-entries-empty')
  })

  it('夜间页同样只有一个入口', () => {
    expect(NIGHT_SRC.match(/<NightEntries/g) ?? []).toHaveLength(1)
    expect(NIGHT_SRC).toContain('panelId="night-entries-page"')
  })

  it('组件不再提供只渲染面板的旁路，一个实例只产出一个面板', () => {
    // 曾经 chat 页用 hideTrigger 再渲染一份面板，导致同页两个面板
    expect(ENTRIES_SRC).not.toContain('hideTrigger')
    expect(ENTRIES_SRC.match(/role="group"/g) ?? []).toHaveLength(1)
    expect(ENTRIES_SRC.match(/aria-label=\{NIGHT_PANEL_TITLE\}/g) ?? []).toHaveLength(1)
  })

  it('空态按钮是输入引导：只聚焦输入并给一句示例，不发送、不调接口、不开面板', () => {
    expect(CHAT_SRC).toContain('function guideNightInput()')
    expect(CHAT_SRC).toContain('setInputExample(')
    expect(CHAT_SRC).toContain('inputRef.current?.focus()')
    const fn = CHAT_SRC.slice(
      CHAT_SRC.indexOf('function guideNightInput()'),
      CHAT_SRC.indexOf('function applyAdvice'),
    )
    expect(fn).not.toContain('send(')
    expect(fn).not.toContain('fetch(')
    expect(fn).not.toContain('setNightPanelOpen')
    // 示例句会渲染到输入框上方，带「示例数据，待审核」标注
    expect(CHAT_SRC).toContain('{inputExample}')
    expect(CHAT_SRC).toContain('setInputExample(null)')
  })
})

describe('夜间问候不落 AR-03', () => {
  it('夜间页：定稿问候（含 120 提示），规则号不含 AR-03，不再补固定就医句', () => {
    const view = buildNightView({ text: '你好', at: NIGHT_AT })
    expect(view.ruleIds).not.toContain('AR-03')
    expect(view.text).toContain('你好，我在。夜间只做简短回答')
    expect(view.text).toContain('你是漏气、憋闷、口干，还是面罩不舒服')
    expect(view.text).toContain('请立即拨打 120')
    expect(view.text).not.toContain('今晚答不上来')
    expect(view.tail).toBeNull()
    expect(view.exits).toContain('转人工')
    expect(view.exits.length).toBeLessThanOrEqual(2)
  })

  it('对话页夜间：你好 → 问候文案，不落 AR-03', () => {
    const out = runChatTurn({ text: '你好', at: NIGHT_AT, session: emptyChatSession() })
    expect(out.ruleIds).not.toContain('AR-03')
    expect(out.text).toContain(NIGHT_GREETING_TEXT)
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

describe('「重新描述」不再产生重复回答', () => {
  const HINT =
    '没关系，重新描述就行：是漏气、憋闷、口干、面罩不舒服，还是机器响/连不上？也可以直接转人工。'

  it('对话页改成聚焦/回填输入，提示定稿五类现象词', () => {
    expect(CHAT_SRC).not.toContain('void send(turns.slice(0, i)')
    expect(CHAT_SRC).toContain('function rephrase')
    expect(CHAT_SRC).toContain('setRephraseHint')
    expect(CHAT_SRC).toContain('inputRef.current?.focus()')
    expect(CHAT_SRC).toContain(HINT)
    expect(CHAT_SRC).toContain('重新描述')
    expect(HINT).toContain('机器响/连不上')
    expect(CHAT_SRC).not.toContain('换个说法')
  })

  it('夜间页同样给五类提示，并保持聚焦 + 回填不发请求', () => {
    expect(NIGHT_SRC).toContain(HINT)
    expect(NIGHT_SRC).toContain('inputRef.current?.focus()')
    expect(NIGHT_SRC).toMatch(/function rephrase\(\)[\s\S]{0,300}setInput\(lastQuestion\)/)
  })
})

describe('夜间约束不变', () => {
  it('仍是最多 3 句 + 两个出口', () => {
    expect(NIGHT_EXITS).toEqual(['重新描述', '转人工'])
    const view = buildNightView({ text: '漏气', at: NIGHT_AT })
    expect(view.exits).toHaveLength(2)
    const answer = answerAtNight({ text: '漏气', at: NIGHT_AT })
    expect(answer.sentences).toBeLessThanOrEqual(3)
  })

  it('问候也不引入第三个出口', () => {
    const view = buildNightView({ text: '在吗', at: NIGHT_AT })
    expect(view.exits.length).toBeLessThanOrEqual(2)
  })

  it('夜间文案统一为「简短」且报告口径锁定 7 点', () => {
    expect(NIGHT_SRC).toContain('夜间只做简短回答，不展开解释、不推课程')
    expect(NIGHT_SRC).toContain('按夜间简短模式再看一遍')
    expect(NIGHT_SRC).not.toContain('明早 6 点')
    expect(CHAT_SRC).not.toContain('明早 6 点')
  })
})
