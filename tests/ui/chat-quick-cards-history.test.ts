/**
 * 快捷卡片只让最新一轮可点 + 「重新描述」统一（白天 / 夜间）。
 *
 * 历史轮次：卡片灰化为 span 只读文字（无 button/Link、无 onClick/href、不可聚焦），
 * 不再触发发送或建单；最新一轮保持 44pt 可点。全局动作（转人工、120）不依赖历史卡片。
 * 「换个说法」全部改为「重新描述」，行为不变：聚焦输入并回填上一问，不发送按钮文字。
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  isLatestAssistantTurn,
  latestAssistantIndex,
} from '@/lib/chat/latest-turn'
import { REPHRASE_EXIT, resolveExitAction } from '@/lib/chat/pb3'
import { NIGHT_EXITS } from '@/lib/scenarios/aa3-night'
import { degrade } from '@/lib/agent/degrade'

function src(path: string): string {
  return readFileSync(join(process.cwd(), path), 'utf8')
}

const CHAT = src('src/app/chat/page.tsx')
const NIGHT_PAGE = src('src/app/night/page.tsx')
const DEGRADE = src('src/lib/agent/degrade.ts')

describe('快捷卡片：只有最新一轮可点', () => {
  it('第一轮助手回复是最新 → 卡片可点', () => {
    const turns = [{ role: 'user' }, { role: 'assistant' }]
    expect(latestAssistantIndex(turns)).toBe(1)
    expect(isLatestAssistantTurn(turns, 1)).toBe(true)
  })

  it('用户再发一轮后，第一轮卡片变成只读，最新一轮仍可点', () => {
    const turns = [
      { role: 'user' },
      { role: 'assistant' },
      { role: 'user' },
      { role: 'assistant' },
    ]
    expect(isLatestAssistantTurn(turns, 1)).toBe(false)
    expect(isLatestAssistantTurn(turns, 3)).toBe(true)
    expect(latestAssistantIndex(turns)).toBe(3)
    expect(latestAssistantIndex([{ role: 'user' }])).toBe(-1)
  })

  it('历史轮次渲染 span 只读文字，无 button/Link、无 onClick/href', () => {
    const at = CHAT.indexOf('function renderExitReadonly')
    const body = CHAT.slice(at, CHAT.indexOf('function renderExit(e', at))
    expect(body).toContain('<span')
    expect(body).not.toContain('<button')
    expect(body).not.toContain('<Link')
    expect(body).not.toContain('onClick')
    expect(body).not.toContain('href')
    // 历史分支确实走只读渲染，最新分支保留可点渲染
    expect(CHAT).toContain('t.exits.map((e) => renderExitReadonly(e))')
    expect(CHAT).toContain('renderExit(e, t, i)')
    expect(CHAT).toContain('const lastAssistant = latestAssistantIndex(turns)')
    expect(CHAT).toContain('i === lastAssistant')
  })

  it('历史轮次不给建单/确认入口，最新一轮仍有 44pt 出口', () => {
    expect(CHAT).toContain('历史轮次不提供建单/确认入口')
    expect(CHAT).toContain('t.handoff.id')
    expect(CHAT).toContain('min-h-touch')
  })
})

describe('「重新描述」白天与夜间统一', () => {
  it('夜间固定出口是「重新描述 / 转人工」', () => {
    expect([...NIGHT_EXITS]).toEqual(['重新描述', '转人工'])
    expect(REPHRASE_EXIT).toBe('重新描述')
  })

  it('白天降级出口也是「重新描述」，且是语义动作而非重发文字', () => {
    expect(resolveExitAction('重新描述')).toBe('rephrase')
    expect(degrade({ kind: 'INTENT' }).nextActions).toContain('重新描述')
    expect(degrade({ kind: 'LLM' }).nextActions).toContain('重新描述')
    expect(CHAT).toContain("action === 'rephrase'")
    expect(CHAT).toContain('rephrase(lastUserTextBefore(index))')
  })

  it('界面不再出现「换个说法」', () => {
    for (const file of ['src/app/chat/page.tsx', 'src/app/night/page.tsx', 'src/lib/agent/degrade.ts']) {
      expect(src(file), file).not.toContain('换个说法')
    }
    expect(NIGHT_PAGE).toContain('重新描述')
    expect(DEGRADE).toContain('请重新描述')
  })
})
