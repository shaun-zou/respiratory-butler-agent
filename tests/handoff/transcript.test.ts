/**
 * 转人工页对话原文（AC-15 / T3-6）。
 *
 * 覆盖：有对话时展示原文与角色时间、无对话时为空态、条数与实际一致、
 * 只取真实记录且不展示系统内部字段。
 */

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  CLAMP_HINT_CHARS,
  HandoffTranscript,
  TranscriptMessageView,
  toggleTranscriptExpanded,
} from '@/components/HandoffTranscript'
import { buildHandoffContext, MAX_RECENT_MESSAGES, type HandoffInput } from '@/lib/handoff/context'
import { recentTranscript, TRANSCRIPT_MAX_LINES, TRANSCRIPT_MAX_ROUNDS, transcriptRounds } from '@/lib/handoff/transcript'

const HANDOFF_SRC = readFileSync(join(process.cwd(), 'src/app/handoff/page.tsx'), 'utf8')
const TRANSCRIPT_COMPONENT_SRC = readFileSync(join(process.cwd(), 'src/components/HandoffTranscript.tsx'), 'utf8')

function input(messages: HandoffInput['messages']): HandoffInput {
  return {
    sessionId: 's-1',
    trigger: 'user',
    topic: 'device_fault',
    messages,
    nights: [],
    device: null,
    tier: 'LB-2',
    hitRuleIds: ['AR-07'],
    disclaimerIds: [],
    aiActions: [],
    userRejections: [],
  }
}

/** 与 store.summarize 相同的落库形态：role / content / at */
function summaryFrom(messages: HandoffInput['messages']): Record<string, unknown> {
  const ctx = buildHandoffContext(input(messages))
  return {
    recentMessages: ctx.recentMessages.map((m) => ({
      role: m.role,
      content: m.content,
      at: m.at.toISOString(),
    })),
    tier: ctx.tier,
    hitRuleIds: ctx.hitRuleIds,
    readable: ctx.readable,
  }
}

function html(summary: Record<string, unknown>): string {
  return renderToStaticMarkup(createElement(HandoffTranscript, { contextSummary: summary }))
}

describe('转人工 · 对话原文', () => {
  it('有对话时展示用户与助手的原文、角色和时间', () => {
    const out = html(
      summaryFrom([
        { role: 'user', content: '昨晚漏气为什么高', at: new Date('2026-03-11T08:00:00Z') },
        { role: 'assistant', content: '漏气 P95 是 24 L/min，先看面罩贴合。', at: new Date('2026-03-11T08:00:05Z') },
      ]),
    )
    expect(out).toContain('昨晚漏气为什么高')
    expect(out).toContain('漏气 P95 是 24 L/min，先看面罩贴合。')
    expect(out).toContain('我')
    expect(out).toContain('助手')
    expect(out).toContain('2026')
    expect(out).toContain('对话原文（最近 5 轮）')
  })

  it('无对话记录时明确写「无对话记录」，不生成占位对话', () => {
    for (const summary of [{}, { recentMessages: [] }, { recentMessages: 'bad' }]) {
      const out = html(summary as Record<string, unknown>)
      expect(out).toContain('无对话记录')
      expect(out).not.toContain('我 ·')
    }
  })

  it('条数与交接上下文一致：最多 10 条，轮数按用户+助手折算', () => {
    const messages = Array.from({ length: 15 }, (_, i) => ({
      role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
      content: `第 ${i} 条`,
      at: new Date(Date.UTC(2026, 2, 11, 8, i)),
    }))
    const summary = summaryFrom(messages)
    const lines = recentTranscript(summary)
    expect(TRANSCRIPT_MAX_LINES).toBe(MAX_RECENT_MESSAGES)
    expect(lines).toHaveLength(MAX_RECENT_MESSAGES)
    expect(lines[0]!.content).toBe('第 5 条')
    expect(lines.at(-1)!.content).toBe('第 14 条')
    expect(transcriptRounds(lines)).toBe(TRANSCRIPT_MAX_ROUNDS)
    expect(html(summary)).not.toContain('第 4 条')
    expect(html(summary)).toContain('第 14 条')
  })

  it('只展示真实记录的 role/content/at，不展示档位、规则等内部字段', () => {
    const summary = summaryFrom([
      { role: 'user', content: '面罩早上有点勒', at: new Date('2026-03-11T08:00:00Z') },
    ])
    ;(summary as Record<string, unknown>).emotionalFlag = true
    const out = html(summary)
    expect(out).toContain('面罩早上有点勒')
    expect(out).not.toContain('LB-2')
    expect(out).not.toContain('AR-07')
    expect(out).not.toContain('emotionalFlag')
  })

  it('非用户/助手轨道（系统、坐席内部）不进入原文', () => {
    const lines = recentTranscript({
      recentMessages: [
        { role: 'system', content: '内部：命中 AR-07', at: '2026-03-11T08:00:00.000Z' },
        { role: 'agent', content: '坐席备注', at: '2026-03-11T08:00:01.000Z' },
        { role: 'user', content: '我昨晚用了 6 小时', at: '2026-03-11T08:00:02.000Z' },
      ],
    })
    expect(lines).toHaveLength(1)
    expect(lines[0]!.content).toBe('我昨晚用了 6 小时')
    expect(html({ recentMessages: [{ role: 'agent', content: '坐席备注' }] })).toContain('无对话记录')
  })

  it('转人工页接线：原文收进「查看已带过去的信息」，默认折叠且顶部不重复', () => {
    // 以真正的 <details> 开标签为锚点（夜间精简版不渲染该折叠区）
    const start = HANDOFF_SRC.indexOf('<details className="mt-2 text-meta text-ink-600">')
    expect(start).toBeGreaterThan(-1)
    const details = HANDOFF_SRC.slice(start, HANDOFF_SRC.indexOf('</details>', start) + 10)
    expect(details).toContain('<details')
    expect(details).not.toContain('open')
    expect(details).toContain('<HandoffTranscript contextSummary={selected.contextSummary} />')
    // 顶部横幅只说数据夜晚数，不再重复「最近 N 轮对话」
    expect(HANDOFF_SRC).not.toContain('轮对话和')
    expect(HANDOFF_SRC).not.toContain('这次没有可展示的对话记录')
    expect(TRANSCRIPT_COMPONENT_SRC).not.toContain('<details')
    expect(TRANSCRIPT_COMPONENT_SRC).toContain('无对话记录')
  })

  it('折叠区压缩展示：角色与时间同行、原文可换行', () => {
    expect(TRANSCRIPT_COMPONENT_SRC).toContain('divide-y')
    expect(TRANSCRIPT_COMPONENT_SRC).toContain('break-words')
    expect(TRANSCRIPT_COMPONENT_SRC).not.toContain('<Section')
  })
})

describe('单条消息两行压缩与「…」展开', () => {
  const SHORT = '好的，我先试试。'
  const LONG =
    '面罩贴合度下降会让漏气量升高，先检查头带松紧和面罩边缘有没有压痕，再看面罩垫是不是该换了。'
  const AT = new Date('2026-03-11T08:00:00Z')

  interface ViewProps {
    role?: 'user' | 'assistant'
    content?: string
    expanded?: boolean
    canExpand?: boolean
  }

  function view(props: ViewProps = {}): string {
    return renderToStaticMarkup(
      createElement(TranscriptMessageView, {
        role: props.role ?? 'user',
        time: '2026/03/11 08:00',
        content: props.content ?? SHORT,
        expanded: props.expanded ?? false,
        canExpand: props.canExpand ?? false,
        contentId: 'transcript-body',
        onToggle: () => {},
      }),
    )
  }

  it('短消息不出现省略号，也不渲染展开控件', () => {
    expect(SHORT.length).toBeLessThanOrEqual(CLAMP_HINT_CHARS)
    const out = view()
    expect(out).not.toContain('…')
    expect(out).not.toContain('aria-expanded')
    expect(out).not.toContain('展开这条消息全文')
  })

  it('长消息折叠时截断为两行，第二行末尾是可点击「…」', () => {
    const out = view({ content: LONG, canExpand: true })
    expect(LONG.length).toBeGreaterThan(CLAMP_HINT_CHARS)
    // 两行截断交给 CSS，320 宽 / 1.5 倍字号下仍只占两行且不横向溢出
    expect(out).toContain('line-clamp-2')
    expect(out).toContain('break-words')
    // 省略号是原生 button：键盘 Enter/Space 可操作，带 aria-expanded / aria-controls
    expect(out).toContain('<button type="button"')
    expect(out).toContain('aria-expanded="false"')
    expect(out).toContain('aria-controls="transcript-body"')
    expect(out).toContain('aria-label="展开这条消息全文"')
    expect(out).toContain('>…</button>')
    // 触控目标不小于 44pt，且贴住内容右下，不另起一行撑宽
    expect(out).toContain('min-h-touch')
    expect(out).toContain('min-w-touch')
    expect(out).toContain('absolute bottom-0 right-0')
  })

  it('点击「…」展开全文：去掉两行截断、全文只出现一次', () => {
    const out = view({ content: LONG, canExpand: true, expanded: true })
    expect(out).not.toContain('line-clamp-2')
    expect(out).toContain('aria-expanded="true"')
    expect(out).toContain('收起')
    expect(out).not.toContain('>…</button>')
    // 展开后不重复原文：长文本在标记里只出现一次
    expect(out.split(LONG)).toHaveLength(2)
  })

  it('再次点击收起：展开态往返，收起后回到两行与「…」', () => {
    let expanded = false
    expanded = toggleTranscriptExpanded(expanded)
    expect(expanded).toBe(true)
    expanded = toggleTranscriptExpanded(expanded)
    expect(expanded).toBe(false)

    // 「…」与「收起」共用同一个切换函数，接线不丢
    expect(TRANSCRIPT_COMPONENT_SRC).toContain('onClick={onToggle}')
    expect(TRANSCRIPT_COMPONENT_SRC).toContain(
      'onToggle={() => setExpanded((v) => toggleTranscriptExpanded(v))}',
    )
    const collapsed = view({ content: LONG, canExpand: true, expanded: toggleTranscriptExpanded(true) })
    expect(collapsed).toContain('line-clamp-2')
    expect(collapsed).toContain('>…</button>')
  })

  it('整段原文：短消息默认无「…」，长消息默认带「…」', () => {
    const short = html(summaryFrom([{ role: 'user', content: SHORT, at: AT }]))
    expect(short).not.toContain('…')

    const long = html(summaryFrom([{ role: 'assistant', content: LONG, at: AT }]))
    expect(long).toContain('line-clamp-2')
    expect(long).toContain('>…</button>')
  })
})
