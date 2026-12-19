/**
 * 入口卡 vs 具体问题卡（T4-2 复验）。
 *
 * 复验问题：PB-3 首页「没有设备？先聊聊」是入口卡，却带 `?q=` 进对话，
 * 落地即自动发送「晚上打鼾、白天犯困，需要检查吗？」——用户还没选话题就被带进一次问答。
 *
 * 锁定：入口卡只进对话（无 q、无自动消息、无请求），展示话题选择；
 * 具体问题卡才带 q；话题点选才发送，且一次点击只发一次。
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  PB3_CHAT_HREF,
  PB3_PROMPT,
  PB3_QUICK_ASK_HREF,
  PB3_QUICK_ASK_PROMPT,
  PB3_TOPICS,
  isConcreteQuestion,
} from '@/lib/chat/pb3'

const SRC = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')
const CHAT = SRC('src/app/chat/page.tsx')
const HOME = SRC('src/app/page.tsx')

/** 取出链接里的 q 参数（没有则 null） */
function qOf(href: string): string | null {
  return new URL(`http://local${href}`).searchParams.get('q')
}

describe('入口卡：只进对话，不自动发消息', () => {
  it('「没有设备？先聊聊」的落点不带问题参数', () => {
    expect(PB3_CHAT_HREF).toBe('/chat?cohort=PB-3')
    expect(qOf(PB3_CHAT_HREF)).toBeNull()
    expect(isConcreteQuestion(qOf(PB3_CHAT_HREF))).toBe(false)
    // 首页仍把入口卡接到这个落点
    expect(HOME).toContain('href: PB3_CHAT_HREF')
  })

  it('具体问题卡才带 ?q=（如首页的「打鼾、憋醒…」卡）', () => {
    expect(qOf(PB3_QUICK_ASK_HREF)).toBe(PB3_QUICK_ASK_PROMPT)
    expect(isConcreteQuestion(qOf(PB3_QUICK_ASK_HREF))).toBe(true)
    expect(HOME).toContain('href={PB3_QUICK_ASK_HREF}')
  })

  it('对话页自动发送只对具体问题生效，空 q 不触发', () => {
    expect(CHAT).toContain('if (!isConcreteQuestion(initial)) return')
    expect(CHAT).not.toContain('if (!initial) return')
    expect(isConcreteQuestion('')).toBe(false)
    expect(isConcreteQuestion('   ')).toBe(false)
    expect(isConcreteQuestion(PB3_PROMPT)).toBe(true)
  })
})

describe('进入后展示话题选择，点选才发送且只发一次', () => {
  it('落地 0 消息、0 请求：空 q 在自动发送前返回', () => {
    // 初始消息列表为空，自动发送被 isConcreteQuestion 拦截后才可能调用 send
    expect(CHAT).toContain('const [turns, setTurns] = useState<ChatTurn[]>([])')
    const autoBlock = CHAT.slice(
      CHAT.indexOf('if (!isConcreteQuestion(initial)) return'),
      CHAT.indexOf('void send(initial)'),
    )
    expect(autoBlock.length).toBeGreaterThan(0)
    expect(autoBlock).not.toContain('fetch(')
    expect(autoBlock).not.toContain('void send(')
  })

  it('PB-3 空态渲染话题卡（含原问法），不是直接发送', () => {
    expect(PB3_TOPICS.length).toBeGreaterThanOrEqual(3)
    expect(PB3_TOPICS).toContain(PB3_PROMPT)
    expect(CHAT).toContain('PB3_TOPICS.map((t) =>')
    expect(CHAT).toContain('onClick={() => void send(t, PB3_COHORT)}')
    // 话题卡在请求进行中禁用，配合 send() 的在途锁，保证单次触发
    expect(CHAT).toMatch(/PB3_TOPICS\.map[\s\S]{0,320}disabled=\{loading\}/)
    expect(CHAT).toContain('if (!text.trim() || sendingRef.current) return')
  })

  it('「先聊聊」出口按钮仍是点一次的动作，不是进入即发', () => {
    expect(CHAT).toContain("if (action === 'pb3_chat')")
    expect(CHAT).toContain('onClick={() => void send(PB3_PROMPT, PB3_COHORT)}')
  })
})
