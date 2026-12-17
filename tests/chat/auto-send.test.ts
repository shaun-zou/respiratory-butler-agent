/**
 * 回归：首页快捷卡片一次点击 / 对话页单个 ?q= 只发送一次。
 *
 * 背景：StrictMode 重复执行 mount effect 会导致两条用户消息 + 两次请求。
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createAutoSendGate, shouldAutoSend } from '@/lib/chat/auto-send'

function src(path: string): string {
  return readFileSync(join(process.cwd(), path), 'utf8')
}

const CHAT = src('src/app/chat/page.tsx')
const HOME = src('src/app/page.tsx')

describe('对话页 ?q= 自动发送只执行一次', () => {
  it('StrictMode 双执行同一个 q，只放行一次发送', () => {
    const gate = createAutoSendGate()
    let sends = 0
    const runAutoSend = (q: string) => {
      if (shouldAutoSend(gate, q)) sends += 1
    }

    runAutoSend('晚上打鼾、白天犯困，需要检查吗？')
    runAutoSend('晚上打鼾、白天犯困，需要检查吗？')
    expect(sends).toBe(1)
  })

  it('不同 q 仍各自自动发送一次，不误伤正常入口', () => {
    const gate = createAutoSendGate()
    expect(shouldAutoSend(gate, 'q1|PB-2')).toBe(true)
    expect(shouldAutoSend(gate, 'q2|PB-2')).toBe(true)
    expect(shouldAutoSend(gate, 'q2|PB-2')).toBe(false)
  })

  it('对话页 effect 使用去重门，且只保留一个 send(initial)', () => {
    expect(CHAT).toContain('shouldAutoSend(autoSendGate.current')
    expect(CHAT).toContain('createAutoSendGate')
    expect((CHAT.match(/void send\(initial\)/g) ?? []).length).toBe(1)
  })
})

describe('首页快捷卡片只做导航，不叠加 onClick 提交', () => {
  it('快捷提问区块只绑定 href，不绑定 onClick', () => {
    const block = HOME.slice(
      HOME.indexOf('<Section title="你可以这样问">'),
      HOME.indexOf('<Section title="你可以做什么">'),
    )
    expect(block).toContain('href={PB3_QUICK_ASK_HREF}')
    expect(block).not.toContain('onClick')
  })

  it('对话页快捷提问按钮每次点击只调用 send 一次', () => {
    const labelAt = CHAT.lastIndexOf('{PB3_QUICK_ASK_LABEL}')
    const button = CHAT.slice(CHAT.lastIndexOf('<button', labelAt), CHAT.indexOf('</button>', labelAt))
    expect((button.match(/send\(PB3_QUICK_ASK_LABEL, PB3_COHORT\)/g) ?? []).length).toBe(1)
  })
})
