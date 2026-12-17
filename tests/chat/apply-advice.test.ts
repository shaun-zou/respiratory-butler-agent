/**
 * 出口「照这个做」的语义动作（apply_advice）。
 *
 * 锁定：点击后按上一条建议直接确认，不再被当成新问题落进
 * 「设备使用 / 数据解读 / 身体不适」的通用澄清；AA-2 复述既有建议；
 * 动作仍写判定留痕与规则号；其他场景复用同一机制；「转人工」不变。
 *
 * 不改 guard 判定、阈值与 SA/AR 话术。
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { emptyChatSession, runChatTurn } from '@/lib/agent/chat-turn'
import {
  ADVICE_HISTORY_LIMIT,
  APPLY_ADVICE_EXIT,
  adviceBody,
  adviceConfirmation,
  adviceIdFor,
  findAdvice,
  rememberAdvice,
  type StoredAdvice,
} from '@/lib/chat/apply-advice'
import { resolveExitAction } from '@/lib/chat/pb3'

const CHAT_PAGE = readFileSync(join(process.cwd(), 'src/app/chat/page.tsx'), 'utf8')
const CHAT_ROUTE = readFileSync(join(process.cwd(), 'src/app/api/chat/route.ts'), 'utf8')

const AT = new Date('2026-03-11T08:00:00Z')
const CLARIFY_OPTIONS = ['设备使用', '机器/面罩', '数据解读', '身体不适']

/** 第一轮：AA-2 漏气 */
function askLeak() {
  return runChatTurn({
    text: '面罩一直漏气，头带怎么调',
    sessionId: 's-aa2',
    session: emptyChatSession(),
    at: AT,
  })
}

function apply(last: ReturnType<typeof askLeak>, adviceId = last.adviceInfo?.id ?? null) {
  return runChatTurn({
    text: APPLY_ADVICE_EXIT,
    sessionId: 's-aa2',
    session: last.session,
    at: new Date(AT.getTime() + 60_000),
    action: { type: 'apply_advice', adviceId },
  })
}

describe('「照这个做」按上一条建议确认', () => {
  it('AA-2 漏气：复述头带 / 漏气 / 连续两晚，不落三类澄清', () => {
    const first = askLeak()
    expect(first.scenario).toBe('AA-2')
    expect(first.exits).toContain(APPLY_ADVICE_EXIT)
    expect(first.adviceInfo?.topic).toBe('leak')

    const out = apply(first)
    expect(out.scenario).toBe('AA-2')
    expect(out.text).toContain('头带')
    expect(out.text).toContain('漏气')
    expect(out.text).toContain('连续两晚')
    for (const option of CLARIFY_OPTIONS) expect(out.text).not.toContain(option)
    expect(out.clarify).toBeNull()
    expect(out.intent).toBeNull()
  })

  it('动作带留痕与规则号：仍记录 AR-01 与档位', () => {
    const first = askLeak()
    const out = apply(first)
    expect(out.ruleIds).toContain('AR-01')
    expect(out.tier).not.toBeNull()
    expect(out.audit).not.toBeNull()
    expect(out.audit?.hitRuleIds).toContain('AR-01')
    expect(out.audit?.tier).toBe(out.tier)
    // 仍走完整链路步骤（8~13 声明与留痕）
    expect(out.steps).toEqual(expect.arrayContaining([8, 11, 13]))
  })

  it('其他场景复用同一机制：只复述该场景已有建议', () => {
    const advice: StoredAdvice = {
      id: 'AA-5-test',
      scenario: 'AA-5',
      steps: ['先把湿化调高一档。', '下周一起回看。'],
      ruleIds: ['AR-04'],
      topic: null,
    }
    const confirmation = adviceConfirmation(advice)
    expect(confirmation.conclusion).toContain('就按刚才那条建议做')
    expect(confirmation.steps).toEqual(advice.steps)
    expect(confirmation.scenario).toBe('AA-5')
    expect(confirmation.ruleIds).toEqual(['AR-04'])

    const body = adviceBody(confirmation)
    expect(body).toContain('先把湿化调高一档')
    for (const option of CLARIFY_OPTIONS) expect(body).not.toContain(option)
  })

  it('建议对不上：直接说明，不退化成三类澄清', () => {
    const first = askLeak()
    const out = apply(first, 'AA-2-missing')
    expect(out.clarify).toBeNull()
    expect(out.text).toContain('没对上')
    for (const option of CLARIFY_OPTIONS) expect(out.text).not.toContain(option)
  })

  it('建议历史只留最近 5 条，旧 id 仍可定位', () => {
    let history: StoredAdvice[] = []
    for (let i = 0; i < ADVICE_HISTORY_LIMIT + 2; i += 1) {
      history = rememberAdvice(history, {
        id: adviceIdFor('AA-2', AT.getTime() + i),
        scenario: 'AA-2',
        steps: [`第 ${i} 条建议`],
        ruleIds: ['AR-01'],
        topic: 'leak',
      })
    }
    expect(history).toHaveLength(ADVICE_HISTORY_LIMIT)
    expect(findAdvice(history, history[0]!.id)?.id).toBe(history[0]!.id)
    expect(findAdvice(history, 'nope')).toBeNull()
    expect(findAdvice(history, null)).toBeNull()
  })
})

describe('出口接线', () => {
  it('「照这个做」解析成语义动作，「转人工」行为不变', () => {
    expect(resolveExitAction(APPLY_ADVICE_EXIT)).toBe('apply_advice')
    expect(resolveExitAction('转人工')).toBe('handoff')
    expect(resolveExitAction('查看人工工单')).toBe('handoff')
  })

  it('客户端带上动作标识与建议 id，服务端按动作分支处理', () => {
    expect(CHAT_PAGE).toContain("type: 'apply_advice'")
    expect(CHAT_PAGE).toContain('adviceId: turn.advice.id')
    expect(CHAT_PAGE).toContain('scenario: turn.advice.scenario')
    expect(CHAT_ROUTE).toContain("z.literal('apply_advice')")
    expect(CHAT_ROUTE).toContain('action: b.action ?? null')
    expect(CHAT_ROUTE).toContain('advice: out.adviceInfo')
  })
})
