/**
 * 夜间出口白名单与底部快捷卡（AA-3 / FR-MON-12 / AC-27）。
 *
 * 锁定：
 * - 夜间口径 = 3 个常规出口（重新描述 / 转人工 / 拨打 120）+ 1 个安全例外（就医）；
 * - 「就医」只触发既有 SA-6 + 120/转人工，不产生 visit_pack；
 * - 「生成沟通材料」等日间入口在夜间被过滤，不渲染、不可点、不跳 /reports/visit-pack；
 * - 底部快捷卡只留症状引导，不再出现动作卡/日间功能入口；
 * - 单次点击只发一次请求。
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { emptyChatSession, runChatTurn } from '@/lib/agent/chat-turn'
import {
  NIGHT_ALLOWED_ACTIONS,
  NIGHT_REGULAR_ACTIONS,
  NIGHT_SAFETY_ACTION,
  NIGHT_SYMPTOM_CHIPS,
  filterNightExits,
  isNightAllowedExit,
} from '@/lib/chat/night-exits'

const SRC = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')
const CHAT = SRC('src/app/chat/page.tsx')
const NIGHT = SRC('src/app/night/page.tsx')
const NIGHT_AT = new Date(2026, 2, 11, 23, 30, 0)

describe('夜间出口白名单', () => {
  it('口径固定为「3 个常规出口 + 1 个安全例外」', () => {
    expect(NIGHT_REGULAR_ACTIONS).toEqual(['rephrase', 'handoff', 'call'])
    expect(NIGHT_SAFETY_ACTION).toBe('medical_advice')
    expect(NIGHT_ALLOWED_ACTIONS).toEqual(['rephrase', 'handoff', 'call', 'medical_advice'])
    for (const e of ['重新描述', '转人工', '立即转人工', '拨打 120', '急救']) {
      expect(isNightAllowedExit(e), e).toBe(true)
    }
    // 安全例外：就医属 SA-6 路径，夜间保留
    expect(isNightAllowedExit('就医')).toBe(true)
    expect(isNightAllowedExit('就医指引')).toBe(true)
  })

  it('日间入口一律被过滤，不留禁用卡', () => {
    const dayExits = ['生成沟通材料', '复诊材料', '沟通材料', '查看报告', '回首页', '我能做什么', '会话管理', '看看你能做什么']
    for (const e of dayExits) expect(isNightAllowedExit(e), e).toBe(false)
    expect(filterNightExits(dayExits)).toEqual([])
  })

  it('连续答不上来后的「明早联系顾问 / 就医」仍保留（安全出口不误删）', () => {
    expect(filterNightExits(['明早联系顾问', '就医'])).toEqual(['明早联系顾问', '就医'])
  })

  it('PB-3 边界问答在夜间不再出现「生成沟通材料」', () => {
    const out = runChatTurn({
      text: '打鼾、憋醒是不是睡眠呼吸暂停？',
      at: NIGHT_AT,
      session: emptyChatSession(),
    })
    const filtered = filterNightExits(out.exits)
    expect(filtered).not.toContain('生成沟通材料')
    expect(filtered.every((e) => isNightAllowedExit(e))).toBe(true)
  })
})

describe('安全例外「就医」只走 SA-6，不碰日间页面', () => {
  it('「就医」经白名单保留，但同批里的材料出口被丢弃', () => {
    expect(filterNightExits(['就医', '生成沟通材料', '复诊材料'])).toEqual(['就医'])
  })

  it('医疗动作的回答出口只有 120/转人工，不含 visit_pack', () => {
    const out = runChatTurn({
      text: '就医',
      at: NIGHT_AT,
      session: emptyChatSession(),
      action: { type: 'medical_advice' },
    })
    expect(out.exits).toEqual(['拨打 120', '转人工'])
    const filtered = filterNightExits(out.exits)
    expect(filtered).toEqual(['拨打 120', '转人工'])
    expect(filtered.every((e) => !/沟通材料|复诊材料/.test(e))).toBe(true)
  })

  it('渲染层：就医按钮只发 medical_advice，不跳材料页/报告/首页', () => {
    const block = CHAT.slice(
      CHAT.indexOf("if (action === 'medical_advice')"),
      CHAT.indexOf("if (action === 'device_clarify')"),
    )
    expect(block).toContain("type: 'medical_advice'")
    expect(block).not.toContain('/reports/visit-pack')
    expect(block).not.toContain('router.replace')
    expect(block).not.toContain('router.push')
  })
})

describe('对话页夜间接入白名单', () => {
  it('回答出口在夜间先过滤再入 turns', () => {
    expect(CHAT).toContain('exits: nightMode ? filterNightExits(dd.exits) : dd.exits')
  })

  it('渲染层兜底：夜间即使漏过滤也不渲染材料入口', () => {
    const block = CHAT.slice(CHAT.indexOf("if (action === 'visit_pack')"), CHAT.indexOf("if (action === 'handoff')"))
    expect(block).toContain('if (nightMode) return null')
    expect(block).toContain('/reports/visit-pack')
  })

  it('夜间不承接 ?q= 材料入口，不跳 /reports/visit-pack', () => {
    expect(CHAT).toContain("if (nightMode && entryAction === 'visit_pack') return")
  })
})

describe('夜间底部快捷卡', () => {
  it('夜间只渲染症状引导卡，日间动作卡不出现', () => {
    const chipsAt = CHAT.indexOf('NIGHT_SYMPTOM_CHIPS.map')
    expect(chipsAt).toBeGreaterThan(-1)
    const elseAt = CHAT.indexOf(') : (', chipsAt)
    const pb3At = CHAT.indexOf('{PB3_QUICK_ASK_LABEL}', chipsAt)
    // 症状卡在夜间分支，PB-3 动作卡只出现在 else（白天）分支
    expect(elseAt).toBeGreaterThan(chipsAt)
    expect(pb3At).toBeGreaterThan(elseAt)
    expect(NIGHT_SYMPTOM_CHIPS).toEqual(['漏气', '憋闷', '口干', '面罩压迫'])
    // 夜间通道页复用同一份症状词，避免两处漂移
    expect(NIGHT).toContain('NIGHT_SYMPTOM_CHIPS.map')
    expect(NIGHT).not.toContain("const QUICK =")
  })

  it('单次点击只触发一次：请求进行中忽略重复点击，按钮同时禁用', () => {
    expect(CHAT).toContain('if (!text.trim() || sendingRef.current) return')
    expect(CHAT).toContain('sendingRef.current = true')
    expect(CHAT).toMatch(/finally \{[\s\S]{0,120}sendingRef\.current = false/)
    expect(CHAT).toContain('disabled={loading}')
  })
})
