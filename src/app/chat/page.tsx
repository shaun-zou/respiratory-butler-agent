'use client'

import { Suspense, useEffect, useId, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { Disclaimer } from '@/components/Disclaimer'
import { DisclaimerOverlay } from '@/components/DisclaimerOverlay'
import { PlaceholderBadge } from '@/components/PlaceholderBadge'
import { AppBar, AppBarAction } from '@/components/AppBar'
import { StateBlock } from '@/components/cards'
import { disclaimerText } from '@/lib/guard/disclaimers'
import { refusalTrace } from '@/lib/guard/trace'
import { timeLabel } from '@/lib/ui/clock'
import { createAutoSendGate, shouldAutoSend } from '@/lib/chat/auto-send'
import {
  PB3_COHORT,
  PB3_PROMPT,
  PB3_QUICK_ASK_LABEL,
  parseCohort,
  resolveExitAction,
  shouldShowSelfCheckNote,
} from '@/lib/chat/pb3'
import type { Cohort } from '@/lib/tracking/events'

interface HandoffView {
  id: string
  status: string
  topic: string
  priority: string
  merged: boolean
  notice: string
}

interface ChatTurn {
  role: 'user' | 'assistant'
  text: string
  tier?: string | null
  exits?: string[]
  checklist?: string[]
  degraded?: string | null
  handoff?: HandoffView | null
  traceNote?: string | null
  ruleIds?: string[]
  kb?: Array<{ kbId: string; title: string; version: string; sourceLevel: string }>
  evidenceNote?: string | null
}

function ChatInner() {
  const params = useSearchParams()
  const router = useRouter()
  const initial = params.get('q') ?? ''
  /** cohort 由 URL 透传，缺省仍为 PB-2；AR-24 的「先聊聊」会切到 PB-3 */
  const [cohort, setCohort] = useState<Cohort>(() => parseCohort(params.get('cohort')))
  const [input, setInput] = useState(initial)
  const [turns, setTurns] = useState<ChatTurn[]>([])
  const [loading, setLoading] = useState(false)
  const [tier, setTier] = useState<string | null>(null)
  /** 流式阶段提示（FR-CHAT-04：已收到 / 读数据 / 生成结论） */
  const [stage, setStage] = useState<string | null>(null)
  /** 正在流式接收的正文片段 */
  const [streamingText, setStreamingText] = useState<string | null>(null)
  const [firstTokenMs, setFirstTokenMs] = useState<number | null>(null)
  /** 夜间守卫跳转过来时带 night=1：顶栏换夜间态并说明原因 */
  const nightMode = params.get('night') === '1'
  const [nightTime, setNightTime] = useState<string | null>(null)
  const reactId = useId()
  const [sessionId, setSessionId] = useState(() => `s-${reactId.replace(/[^a-zA-Z0-9]/g, '')}`)
  /** StrictMode 会重复执行 effect：同一个 ?q= 只自动发送一次 */
  const autoSendGate = useRef(createAutoSendGate())

  // 会话管理：URL 或本地记录复用同一 sessionId，删除后立即换新
  useEffect(() => {
    const fromUrl = params.get('sessionId')
    const isNew = params.get('new') === '1'
    const stored = typeof window !== 'undefined' ? localStorage.getItem('resp-chat-session') : null
    const id = isNew ? `s-${Date.now().toString(36)}` : fromUrl ?? stored ?? sessionId
    setSessionId(id)
    if (typeof window !== 'undefined') localStorage.setItem('resp-chat-session', id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (params.get('night') === '1') setNightTime(timeLabel(new Date()))
  }, [params])

  useEffect(() => {
    if (!initial) return
    // StrictMode 双执行/重渲染下，同一个 q 只发送一次（requestId 幂等语义不变）
    const key = `${initial}|${params.get('cohort') ?? ''}`
    if (!shouldAutoSend(autoSendGate.current, key)) return
    void send(initial)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function applyFinal(d: Record<string, unknown>) {
    const dd = d as {
      text: string
      tier?: string | null
      exits?: string[]
      checklist?: string[]
      degraded?: string | null
      handoff?: HandoffView | null
      scenario?: string | null
      ruleIds?: string[]
      auditRecorded?: boolean
      kb?: ChatTurn['kb']
      evidenceNote?: string | null
      firstTokenMs?: number
    }
    setTier(dd.tier ?? tier)
    if (typeof dd.firstTokenMs === 'number') setFirstTokenMs(dd.firstTokenMs)
    const trace = refusalTrace({
      scenario: (dd.scenario ?? null) as Parameters<typeof refusalTrace>[0]['scenario'],
      tier: dd.tier ?? null,
      ruleIds: dd.ruleIds ?? [],
      auditRecorded: dd.auditRecorded === true,
    })
    setTurns((t) => [
      ...t,
      {
        role: 'assistant',
        text: dd.text,
        tier: dd.tier,
        exits: dd.exits,
        checklist: dd.checklist,
        degraded: dd.degraded,
        handoff: dd.handoff,
        traceNote: trace.note,
        ruleIds: dd.ruleIds ?? [],
        kb: dd.kb ?? [],
        evidenceNote: dd.evidenceNote ?? null,
      },
    ])
  }

  async function send(text: string, nextCohort: Cohort = cohort) {
    if (!text.trim()) return
    if (nextCohort !== cohort) setCohort(nextCohort)
    setTurns((t) => [...t, { role: 'user', text }])
    setInput('')
    setLoading(true)
    setStage('已收到 · 正在查你的数据')
    setStreamingText(null)
    try {
      const requestId = `${sessionId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text, sessionId, sessionTier: tier, requestId, cohort: nextCohort }),
      })
      if (!res.ok) throw new Error('请求失败')

      const contentType = res.headers.get('content-type') ?? ''
      if (!contentType.includes('ndjson') || !res.body) {
        // 幂等回放或旧接口：一次性 JSON
        applyFinal(await res.json())
        return
      }

      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      let acc = ''
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split('\n')
        buffer = lines.pop() ?? ''
        for (const line of lines) {
          if (!line.trim()) continue
          const ev = JSON.parse(line) as
            | { type: 'ack'; text: string }
            | { type: 'stage'; stage: string; text: string }
            | { type: 'chunk'; text: string }
            | { type: 'final'; payload: Record<string, unknown> }
            | { type: 'error'; error: string; degraded: string }
          if (ev.type === 'ack' || ev.type === 'stage') {
            setStage(ev.text)
          } else if (ev.type === 'chunk') {
            acc += ev.text
            setStreamingText(acc)
            setStage(null)
          } else if (ev.type === 'final') {
            applyFinal(ev.payload)
            setStreamingText(null)
            setStage(null)
          } else if (ev.type === 'error') {
            setTurns((t) => [...t, { role: 'assistant', text: ev.error, degraded: ev.degraded }])
            setStage(null)
          }
        }
      }
    } catch {
      setTurns((t) => [...t, { role: 'assistant', text: '这次没生成好，我换个说法。', degraded: 'LLM' }])
    } finally {
      setLoading(false)
      setStage(null)
      setStreamingText(null)
    }
  }

  async function openHandoff(ticketId?: string, anchor = '') {
    let id = ticketId
    if (!id) {
      const res = await fetch('/api/handoff', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId, topic: 'user_request', trigger: 'user', priority: 'normal' }),
      })
      const d = await res.json()
      if (res.ok) id = d.ticket?.id
    }
    router.push(
      `/handoff?sessionId=${encodeURIComponent(sessionId)}${id ? `&ticket=${encodeURIComponent(id)}` : ''}${anchor}`,
    )
  }

  /** 单条出口：急救 / 沟通材料导航 / 转人工 / PB-3 先聊 / 普通重发；每轮最多 2 个，其余收进「更多」 */
  function renderExit(e: string, turn: ChatTurn) {
    const action = resolveExitAction(e)
    if (action === 'call') {
      return (
        <a
          key={e}
          href="tel:120"
          className="inline-flex min-h-touch items-center rounded border border-action-700 px-3 text-sm text-action-700"
        >
          {e}
        </a>
      )
    }
    if (action === 'visit_pack') {
      return (
        <Link
          key={e}
          href="/reports/visit-pack"
          className="inline-flex min-h-touch items-center rounded border border-line-strong px-3 text-sm text-ink-700"
        >
          {e}
        </Link>
      )
    }
    if (action === 'handoff') {
      return (
        <button
          key={e}
          type="button"
          onClick={() =>
            void openHandoff(
              turn.handoff?.id,
              /留言/.test(e) ? '#handoff-message' : /通知家人/.test(e) ? '#handoff-phone' : '',
            )
          }
          className="min-h-touch rounded border border-line-strong px-3 text-sm text-ink-700"
        >
          {e}
        </button>
      )
    }
    if (action === 'pb3_chat') {
      return (
        <button
          key={e}
          type="button"
          onClick={() => void send(PB3_PROMPT, PB3_COHORT)}
          className="min-h-touch rounded border border-line-strong px-3 text-sm text-ink-700"
        >
          {e}
        </button>
      )
    }
    return (
      <button
        key={e}
        type="button"
        onClick={() => void send(e)}
        className="min-h-touch rounded border border-line-strong px-3 text-sm text-ink-700"
      >
        {e}
      </button>
    )
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col px-4 py-4">
      <AppBar
        title="对话"
        backHref="/"
        backLabel="首页"
        night={nightMode}
        timeLabel={nightMode ? nightTime ?? undefined : undefined}
        right={
          <AppBarAction href={`/handoff?sessionId=${encodeURIComponent(sessionId)}`} label="转人工">
            转人工
          </AppBarAction>
        }
      />

      <DisclaimerOverlay />

      {nightMode ? (
        <p className="mt-2 rounded-card border border-night-line bg-night-bg p-3 text-body-sm text-night-text">
          现在是夜间极简时段，明早再看报告。你可以先告诉我哪里不舒服。
        </p>
      ) : null}

      <div className="mt-2 flex justify-end gap-3">
        <Link href="/capabilities" className="text-meta text-ink-600 underline">
          我能做什么
        </Link>
        <Link href="/sessions" className="text-meta text-ink-600 underline">
          会话管理
        </Link>
      </div>

      <div className="mt-1 flex-1 space-y-3 overflow-y-auto" role="log" aria-live="polite" aria-label="对话消息">
        <Disclaimer text={disclaimerText('SA-1', { short: true })} />
        {turns.length === 0 && !loading && !stage && !streamingText ? (
          <>
            <StateBlock
              kind="empty"
              text="先说一句就行，或者看看我能做什么。"
              action={{ label: '看能力清单', href: '/capabilities' }}
              secondaryAction={{ label: '转人工', href: `/handoff?sessionId=${encodeURIComponent(sessionId)}` }}
            />
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void send(PB3_QUICK_ASK_LABEL, PB3_COHORT)}
                className="min-h-touch rounded border border-line-strong px-3 text-sm text-ink-700"
              >
                {PB3_QUICK_ASK_LABEL}
              </button>
            </div>
          </>
        ) : null}
        {turns.map((t, i) =>
          t.role === 'user' ? (
            <div key={i} className="flex justify-end">
              <p className="max-w-[80%] rounded-lg bg-ink-900 px-3 py-2 text-sm text-white">{t.text}</p>
            </div>
          ) : (
            <div key={i} className="space-y-2">
              <div className="rounded-lg border border-line bg-surface p-3">
                <p className="whitespace-pre-line text-sm text-ink-900">
                  {t.text}
                  {shouldShowSelfCheckNote(t.ruleIds) ? <PlaceholderBadge /> : null}
                </p>
                {t.degraded ? (
                  <p className="mt-1 text-meta text-watch-700">
                    降级：{t.degraded}
                    <PlaceholderBadge />
                  </p>
                ) : null}
                {t.traceNote ? (
                  <p className="mt-1 text-meta text-ink-600">{t.traceNote}</p>
                ) : null}
                {t.kb && t.kb.length > 0 ? (
                  <p className="mt-1 text-meta text-ink-600">
                    依据：
                    {t.kb.map((r) => `${r.sourceLevel} ${r.kbId} ${r.title}（${r.version}）`).join('；')}
                    <PlaceholderBadge />
                  </p>
                ) : null}
                {t.evidenceNote ? (
                  <p className="mt-1 text-meta text-watch-700">{t.evidenceNote}</p>
                ) : null}
              </div>
              {t.checklist && t.checklist.length > 0 ? (
                <ul className="ml-1 space-y-1 text-sm text-ink-600">
                  {t.checklist.map((c) => (
                    <li key={c}>· {c}</li>
                  ))}
                </ul>
              ) : null}
              {t.handoff ? (
                <div className="rounded-lg border border-watch-700/40 bg-watch-50 p-3 text-sm text-watch-700">
                  <p>
                    已生成转人工草稿 <strong>{t.handoff.id}</strong>（待你确认），确认后才会提交。
                  </p>
                  <p className="mt-1 text-meta">{t.handoff.notice}</p>
                  <Link
                    href={`/handoff?sessionId=${encodeURIComponent(sessionId)}&ticket=${encodeURIComponent(t.handoff.id)}`}
                    className="mt-2 inline-flex min-h-touch items-center rounded border border-watch-700/50 px-3 text-sm"
                  >
                    {t.handoff.merged ? '查看合并后的工单' : '查看并确认转人工'}
                  </Link>
                </div>
              ) : null}
              {t.exits && t.exits.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {/* 每轮出口 ≤2：1 主行动 + 1 退路，第三项起收进「更多」（§5.3.1/§5.3.2） */}
                  {t.exits.slice(0, 2).map((e) => renderExit(e, t))}
                  {t.exits.length > 2 ? (
                    <details className="w-full">
                      <summary className="inline-flex min-h-touch items-center rounded border border-line-strong px-3 text-sm text-ink-600">
                        更多
                      </summary>
                      <div className="mt-2 flex flex-wrap gap-2">{t.exits.slice(2).map((e) => renderExit(e, t))}</div>
                    </details>
                  ) : null}
                </div>
              ) : null}
              {t.degraded ? (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void send(turns.slice(0, i).reverse().find((x) => x.role === 'user')?.text ?? '')}
                    className="min-h-touch rounded border border-line-strong px-3 text-sm text-ink-700"
                  >
                    换个说法
                  </button>
                  <Link
                    href={`/handoff?sessionId=${encodeURIComponent(sessionId)}`}
                    className="min-h-touch rounded border border-line-strong px-3 text-sm text-ink-700"
                  >
                    转人工
                  </Link>
                </div>
              ) : null}
            </div>
          ),
        )}
        {streamingText !== null ? (
          <div className="rounded-lg border border-line bg-surface p-3">
            <p className="whitespace-pre-line text-sm text-ink-900">{streamingText}</p>
            <p className="mt-1 text-meta text-ink-600">正在输出…</p>
          </div>
        ) : null}
        {stage ? <p className="text-sm text-ink-600">{stage}</p> : null}
        {loading && !stage && streamingText === null ? <p className="text-sm text-ink-600">生成中…</p> : null}
        {firstTokenMs !== null ? (
          <p className="text-meta text-ink-600">本次首字 {firstTokenMs}ms（真实测量）</p>
        ) : null}
      </div>

      <form
        className="mt-3 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          void send(input)
        }}
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="继续问…"
          className="min-h-touch flex-1 rounded-lg border border-line-strong px-3 text-sm"
        />
        <button type="submit" className="min-h-touch rounded-lg bg-brand-700 px-4 text-sm text-white">
          发送
        </button>
      </form>
    </main>
  )
}

export default function ChatPage() {
  return (
    <Suspense fallback={<p className="p-4 text-sm text-ink-600">加载中…</p>}>
      <ChatInner />
    </Suspense>
  )
}
