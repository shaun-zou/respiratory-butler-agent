'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { PlaceholderBadge } from '@/components/PlaceholderBadge'
import { StateBlock } from '@/components/cards'
import type { SessionSummary } from '@/lib/chat/sessions'

/** PG-26 会话管理（FR-CHAT-09）：历史会话列表、删除、全部清空。 */
export default function SessionsPage() {
  const [sessions, setSessions] = useState<SessionSummary[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  async function load() {
    try {
      const res = await fetch('/api/sessions')
      const d = await res.json()
      if (!res.ok) throw new Error('加载失败')
      setSessions(d.sessions as SessionSummary[])
    } catch {
      setError('这次没加载出来，可以稍后再试。')
    }
  }

  useEffect(() => {
    void load()
  }, [])

  async function remove(sessionId: string) {
    if (!window.confirm('删除后不可恢复，确认删除这段会话？')) return
    setError(null)
    const res = await fetch(`/api/sessions?sessionId=${encodeURIComponent(sessionId)}`, { method: 'DELETE' })
    if (!res.ok) {
      setError('删除失败，可以再试一次。')
      return
    }
    setNotice('已删除，上下文下一轮立即剔除。')
    await load()
  }

  async function clearAll() {
    if (!window.confirm('清空全部会话消息？删除后不可恢复。')) return
    setError(null)
    const res = await fetch('/api/sessions?all=1', { method: 'DELETE' })
    if (!res.ok) {
      setError('清空失败，可以再试一次。')
      return
    }
    setNotice('已清空全部会话。')
    await load()
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col gap-4 px-4 py-6">
      <header className="flex items-center justify-between">
        <Link href="/chat" className="text-sm text-slate-500">
          ← 对话
        </Link>
        <h1 className="text-base font-semibold text-slate-900">
          会话管理
          <PlaceholderBadge />
        </h1>
        <Link href="/" className="text-sm text-slate-500">
          首页
        </Link>
      </header>

      {error ? <StateBlock kind="degraded" text={error} /> : null}
      {notice ? (
        <p className="rounded border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>
      ) : null}
      {!sessions && !error ? (
        <div className="space-y-2" aria-busy="true">
          <div className="h-16 animate-pulse rounded-xl bg-slate-100" />
          <div className="h-16 animate-pulse rounded-xl bg-slate-100" />
        </div>
      ) : null}

      {sessions && sessions.length === 0 ? (
        <StateBlock kind="empty" text="还没有历史会话，去对话里说一句就会出现在这里。" action="去对话" />
      ) : null}

      {sessions && sessions.length > 0 ? (
        <>
          <ul className="space-y-2">
            {sessions.map((s) => (
              <li key={s.sessionId} className="rounded-xl border border-slate-200 bg-white p-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-sm text-slate-900">
                      {new Date(s.lastAt).toLocaleString('zh-CN', { hour12: false })}
                    </p>
                    <p className="mt-1 text-[12px] text-slate-500">
                      {s.turns} 条消息 · {s.maxTier ?? '未定档'} · {s.sessionId.slice(0, 12)}
                    </p>
                    <p className="mt-1 text-sm text-slate-700">
                      {s.lastUserText ? `最后提问：${s.lastUserText}` : '（只有助手消息）'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void remove(s.sessionId)}
                    className="min-h-[36px] shrink-0 rounded border border-red-300 px-2 text-[12px] text-red-700"
                  >
                    删除
                  </button>
                </div>
              </li>
            ))}
          </ul>
          <button
            type="button"
            onClick={() => void clearAll()}
            className="min-h-[44px] rounded border border-red-300 px-3 text-sm text-red-700"
          >
            清空全部会话
          </button>
        </>
      ) : null}

      <p className="text-[12px] text-slate-400">
        删除立即生效且不可恢复；转人工工单不会随会话删除，仍可在转人工页查看。
      </p>
      <Link href="/chat" className="min-h-[44px] rounded bg-slate-900 px-4 text-center text-sm leading-[44px] text-white">
        继续对话
      </Link>
    </main>
  )
}
