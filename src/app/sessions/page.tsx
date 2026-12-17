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
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-4 px-4 py-6">
      <header className="flex items-center justify-between">
        <Link href="/chat" className="text-sm text-ink-500">
          ← 对话
        </Link>
        <h1 className="text-base font-semibold text-ink-900">
          会话管理
          <PlaceholderBadge />
        </h1>
        <Link href="/" className="text-sm text-ink-500">
          首页
        </Link>
      </header>

      {error ? <StateBlock kind="degraded" text={error} /> : null}
      {notice ? (
        <p className="rounded border border-good-700/40 bg-good-50 p-3 text-sm text-good-700">{notice}</p>
      ) : null}
      {!sessions && !error ? (
        <div className="space-y-2" aria-busy="true">
          <div className="h-16 animate-pulse rounded-card bg-surface-2" />
          <div className="h-16 animate-pulse rounded-card bg-surface-2" />
        </div>
      ) : null}

      {sessions && sessions.length === 0 ? (
        <StateBlock kind="empty" text="还没有历史会话，去对话里说一句就会出现在这里。" action="去对话" />
      ) : null}

      {sessions && sessions.length > 0 ? (
        <>
          <ul className="space-y-2">
            {sessions.map((s) => (
              <li key={s.sessionId} className="rounded-card border border-line bg-surface p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-ink-900">
                      {s.lastUserText ?? '（未命名会话）'}
                    </p>
                    <p className="mt-1 text-meta text-ink-600">
                      {new Date(s.lastAt).toLocaleString('zh-CN', { hour12: false })} · {s.turns} 条消息
                      {s.maxTier ? ` · 提示级别：${s.maxTier}` : ''}
                    </p>
                    <p className="mt-1 text-meta text-ink-600">会话编号 {s.sessionId.slice(0, 12)}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void remove(s.sessionId)}
                    className="min-h-touch shrink-0 rounded border border-action-700 px-2 text-meta text-action-700"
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
            className="min-h-touch rounded border border-action-700 px-3 text-sm text-action-700"
          >
            清空全部会话
          </button>
        </>
      ) : null}

      <p className="text-meta text-ink-600">
        删除立即生效且不可恢复；人工服务单不会随会话删除，仍可在转人工页查看。
      </p>
      <Link href="/chat" className="inline-flex min-h-touch items-center justify-center rounded bg-brand-700 px-4 text-center text-sm text-white">
        继续对话
      </Link>
    </main>
  )
}
