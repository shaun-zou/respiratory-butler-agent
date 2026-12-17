/**
 * QC-5：「机器/面罩」候选与设备现象映射（FR-CHAT-04 / AC-17 澄清用例集）。
 *
 * 锁定：候选不再叫「设备使用」，点击后返回二次分流而不是把分类词原样发送；
 * 现象按映射表进入 AA-2 / AA-1 / AR-01 / AA-4；任何设备候选都不得落到 AR-03 睡眠卫生；
 * 说不清时二次澄清后转人工，不硬答。不改 guard 判定、阈值与 SA/AR 话术。
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { emptyChatSession, runChatTurn, type ChatData } from '@/lib/agent/chat-turn'
import { clarifyIntent } from '@/lib/intent/clarify'
import {
  DEVICE_CLARIFY_OPTIONS,
  DEVICE_CLARIFY_OPTION,
  DEVICE_CLARIFY_OPTION_BACKUP,
  DEVICE_CLARIFY_QUESTION,
  isDeviceClarifyOption,
} from '@/lib/chat/device-clarify'
import { resolveExitAction } from '@/lib/chat/pb3'
import type { NightMetrics } from '@/lib/rules/metrics'

const CHAT_SRC = readFileSync(join(process.cwd(), 'src/app/chat/page.tsx'), 'utf8')
const CLARIFY_SRC = readFileSync(join(process.cwd(), 'src/lib/intent/clarify.ts'), 'utf8')
const ROUTE_SRC = readFileSync(join(process.cwd(), 'src/app/api/chat/route.ts'), 'utf8')

const AT = new Date(2026, 2, 11, 10, 0, 0)
const SLEEP_HYGIENE = '睡前 3 小时'

function night(date: string): NightMetrics {
  return {
    nightDate: date,
    usageMinutes: 432,
    adherenceOk: true,
    ahi: 4.1,
    leakMedian: 8,
    leakP95: 12.3,
    pressureAvg: null,
    pressureP95: null,
    interruptions: 0,
    sampleHours: 7.1,
    segmentCount: 3,
    quality: 'A',
    isBackfilled: false,
  }
}

function data(): ChatData {
  const nights = [5, 6, 7, 8, 9, 10, 11].map((d) => night(`2026-03-${String(d).padStart(2, '0')}`))
  const latest = nights.at(-1)!
  return {
    nightDate: latest.nightDate,
    metrics: latest,
    nights,
    lastUpdate: '07:10',
    deviceModel: 'SIM-100',
    sampleNights: nights.length,
  }
}

function ask(text: string) {
  return runChatTurn({ text, data: data(), at: AT, session: emptyChatSession() })
}

describe('QC-5 候选文案与动作', () => {
  it('INT-01 候选显示「机器/面罩」，不再出现「设备使用」', () => {
    const turn = clarifyIntent(['INT-01', 'INT-02', 'INT-03'])
    expect(turn.options).toContain(DEVICE_CLARIFY_OPTION)
    expect(turn.options).not.toContain('设备使用')
    expect(CLARIFY_SRC).toContain('DEVICE_CLARIFY_OPTION')
  })

  it('候选走 device_clarify 语义动作，不当普通文本重发', () => {
    expect(isDeviceClarifyOption(DEVICE_CLARIFY_OPTION)).toBe(true)
    expect(isDeviceClarifyOption(DEVICE_CLARIFY_OPTION_BACKUP)).toBe(true)
    expect(resolveExitAction(DEVICE_CLARIFY_OPTION)).toBe('device_clarify')
    expect(resolveExitAction(DEVICE_CLARIFY_OPTION_BACKUP)).toBe('device_clarify')
    expect(CHAT_SRC).toContain("type: 'device_clarify'")
    expect(ROUTE_SRC).toContain("z.literal('device_clarify')")
  })

  it('点击候选返回二次分流引导：只澄清、不给睡眠卫生', () => {
    const out = runChatTurn({
      text: DEVICE_CLARIFY_OPTION,
      data: data(),
      at: AT,
      session: emptyChatSession(),
      action: { type: 'device_clarify' },
    })
    expect(out.text).toContain('请说具体一点')
    expect(out.text).toContain(DEVICE_CLARIFY_QUESTION.slice(0, 10))
    expect(out.clarify?.slot).toBe('device_symptom')
    expect(out.exits).toEqual([...DEVICE_CLARIFY_OPTIONS])
    expect(out.text).not.toContain(SLEEP_HYGIENE)
    expect(out.ruleIds).toEqual([])
  })
})

describe('QC-5 设备类候选禁止落到 AR-03', () => {
  for (const text of ['设备使用', '机器/面罩', '设备问题', '机器', '面罩']) {
    it(`「${text}」不返回睡眠卫生（AR-03）`, () => {
      const r = ask(text)
      expect(r.text).not.toContain(SLEEP_HYGIENE)
      expect(r.ruleIds).not.toContain('AR-03')
    })
  }
})

describe('QC-5 现象映射表', () => {
  const rows: Array<{ text: string; scenario: string | null; rule?: string; must: string }> = [
    { text: '面罩漏风', scenario: 'AA-2', must: '头带' },
    { text: '头带松', scenario: 'AA-2', must: '头带' },
    { text: '戴不牢', scenario: 'AA-2', must: '头带' },
    { text: '压痕', scenario: 'AA-2', must: '头带' },
    { text: '勒得慌', scenario: 'AA-2', must: '头带' },
    { text: '有点憋闷', scenario: 'AA-2', must: '摘下来' },
    { text: '口干', scenario: 'AA-2', must: '湿化' },
    { text: '机器滴滴响', scenario: null, rule: 'AR-01', must: '佩戴顺序' },
    { text: '设备漏水', scenario: null, rule: 'AR-01', must: '佩戴顺序' },
    { text: '清洁怎么弄', scenario: null, rule: 'AR-01', must: '佩戴顺序' },
    { text: '蓝牙连不上', scenario: 'AA-1', must: '蓝牙' },
    { text: '昨晚用了多久', scenario: 'AA-4', rule: 'AR-04', must: '使用' },
  ]

  for (const row of rows) {
    it(`「${row.text}」→ ${row.scenario ?? row.rule}`, () => {
      const r = ask(row.text)
      expect(r.scenario).toBe(row.scenario)
      if (row.rule) expect(r.ruleIds).toContain(row.rule)
      expect(r.text).toContain(row.must)
      expect(r.text).not.toContain(SLEEP_HYGIENE)
    })
  }

  it('憋闷伴胸痛走既有急救路径，不给设备技巧', () => {
    const r = ask('憋闷还胸痛')
    expect(r.scenario).toBe('AA-7')
    expect(r.exits).toContain('拨打 120')
    expect(r.text).not.toContain(SLEEP_HYGIENE)
  })
})

describe('QC-5 说不清：二次澄清后转人工，不硬答', () => {
  it('澄清两轮后给降级出口，不再重复追问', () => {
    const first = runChatTurn({
      text: DEVICE_CLARIFY_OPTION,
      at: AT,
      session: emptyChatSession(),
      action: { type: 'device_clarify' },
    })
    expect(first.clarify).not.toBeNull()

    const second = runChatTurn({
      text: DEVICE_CLARIFY_OPTION,
      at: AT,
      session: first.session,
      action: { type: 'device_clarify' },
    })
    expect(second.clarify).not.toBeNull()

    const third = runChatTurn({
      text: DEVICE_CLARIFY_OPTION,
      at: AT,
      session: second.session,
      action: { type: 'device_clarify' },
    })
    expect(third.clarify).toBeNull()
    expect(third.degraded).toBe('INTENT')
    expect(third.exits.length).toBeGreaterThan(0)
    expect(third.text).not.toContain(SLEEP_HYGIENE)
  })
})
