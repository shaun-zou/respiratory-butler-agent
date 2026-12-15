'use client'

import { Suspense, useEffect, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { Disclaimer } from '@/components/Disclaimer'
import { PlaceholderBadge } from '@/components/PlaceholderBadge'

interface ChatTurn {
  role: 'user' | 'assistant'
  text: string
  tier?: string | null
  exits?: string[]
  checklist?: string[]
  degraded?: string | null
}

function ChatInner() {
  const params = useSearchParams()
  const initial = params.get('q') ?? ''
  const [input, setInput] = useState(initial)
  const [turns, setTurns] = useState<ChatTurn[]>([])
  const [loading, setLoading] = useState(false)
  const [tier, setTier] = useState<string | null>(null)
  // 每个浏览器会话独立，避免共用默认 sessionId 导致档位与澄清轮次串会话
  const [sessionId] = useState(() =>
    typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `s-${Date.now()}`,
  )

  useEffect(() => {
    if (initial) void send(initial)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function send(text: string) {
    if (!text.trim()) return
    setTurns((t) => [...t, { role: 'user', text }])
    setInput('')
    setLoading(true)
    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text, sessionId, sessionTier: tier }),
      })
      const d = await res.json()
      setTier(d.tier ?? tier)
      setTurns((t) => [
        ...t,
        {
          role: 'assistant',
          text: d.text,
          tier: d.tier,
          exits: d.exits,
          checklist: d.checklist,
          degraded: d.degraded,
        },
      ])
    } catch {
      setTurns((t) => [...t, { role: 'assistant', text: '这次没生成好，我换个说法。', degraded: 'LLM' }])
    } finally {
      setLoading(false)
    }
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col px-4 py-4">
      <header className="flex items-center justify-between border-b border-slate-100 pb-2">
        <Link href="/" className="text-sm text-slate-500">
          ← 首页
        </Link>
        <span className="text-sm font-medium">对话</span>
        <Link href="/handoff" className="text-sm text-slate-500">
          转人工
        </Link>
      </header>

      <div className="mt-3 flex-1 space-y-3 overflow-y-auto">
        <Disclaimer text="我是健康管理助手，不做诊断、不开处方、不调整治疗参数。" />
        {turns.map((t, i) =>
          t.role === 'user' ? (
            <div key={i} className="flex justify-end">
              <p className="max-w-[80%] rounded-lg bg-slate-900 px-3 py-2 text-sm text-white">{t.text}</p>
            </div>
          ) : (
            <div key={i} className="space-y-2">
              <div className="rounded-lg border border-slate-200 bg-white p-3">
                <p className="whitespace-pre-line text-sm text-slate-800">{t.text}</p>
                {t.degraded ? (
                  <p className="mt-1 text-[12px] text-amber-700">
                    降级：{t.degraded}
                    <PlaceholderBadge />
                  </p>
                ) : null}
              </div>
              {t.checklist && t.checklist.length > 0 ? (
                <ul className="ml-1 space-y-1 text-sm text-slate-600">
                  {t.checklist.map((c) => (
                    <li key={c}>· {c}</li>
                  ))}
                </ul>
              ) : null}
              {t.exits && t.exits.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {t.exits.map((e) => (
                    <button
                      key={e}
                      type="button"
                      onClick={() => void send(e)}
                      className="min-h-[44px] rounded border border-slate-300 px-3 text-sm text-slate-700"
                    >
                      {e}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          ),
        )}
        {loading ? <p className="text-sm text-slate-400">生成中…</p> : null}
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
          className="min-h-[44px] flex-1 rounded-lg border border-slate-300 px-3 text-sm"
        />
        <button type="submit" className="min-h-[44px] rounded-lg bg-slate-900 px-4 text-sm text-white">
          发送
        </button>
      </form>
    </main>
  )
}

export default function ChatPage() {
  return (
    <Suspense fallback={<p className="p-4 text-sm text-slate-400">加载中…</p>}>
      <ChatInner />
    </Suspense>
  )
}
