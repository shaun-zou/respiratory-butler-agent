'use client'

import { useEffect, useId, useState } from 'react'
import Link from 'next/link'
import { Disclaimer } from '@/components/Disclaimer'
import { PlaceholderBadge } from '@/components/PlaceholderBadge'
import { StateBlock } from '@/components/cards'
import { disclaimerText } from '@/lib/guard/disclaimers'
import type { DisclaimerId } from '@/lib/types'
import {
  DISCONNECT_REASONS,
  type DisconnectReason,
  type DisconnectView,
} from '@/lib/scenarios/prep13-disconnect'

interface LoadState {
  empty: boolean
  nights: string[]
  selectedNight: string | null
  view: DisconnectView
}

/**
 * PG-11 摘机与放弃承接（FR-PREP-13）。
 * 昨夜事实 + 原因归类 + 1 条改进 + 不追责表述；连续 3 晚放弃给转人工候选。
 */
export default function DisconnectPage() {
  const reactId = useId()
  const [sessionId] = useState(() => `s-disconnect-${reactId.replace(/[^a-zA-Z0-9]/g, '')}`)
  const [state, setState] = useState<LoadState | null>(null)
  const [view, setView] = useState<DisconnectView | null>(null)
  const [handoff, setHandoff] = useState<{ id: string; notice: string } | null>(null)
  const [night, setNight] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function load(nightDate: string | null) {
    setError(null)
    setHandoff(null)
    try {
      const query = nightDate ? `?night=${encodeURIComponent(nightDate)}` : ''
      const res = await fetch(`/api/night/disconnect${query}`)
      const d = await res.json()
      if (!res.ok) throw new Error('加载失败')
      setState(d as LoadState)
      setView(d.view as DisconnectView)
      setNight((d.selectedNight ?? null) as string | null)
    } catch {
      setError('这次没加载出来，可以稍后再试。')
    }
  }

  useEffect(() => {
    void load(null)
  }, [])

  async function choose(reason: DisconnectReason) {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch('/api/night/disconnect', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ reason, sessionId, night: night ?? undefined }),
      })
      const d = await res.json()
      if (!res.ok) throw new Error('提交失败')
      setView(d.view as DisconnectView)
      setHandoff(d.handoff ?? null)
    } catch {
      setError('这次没提交成功，可以再点一次。')
    } finally {
      setLoading(false)
    }
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-4 px-4 py-6">
      <header className="flex items-center justify-between">
        <Link href="/" className="inline-flex min-h-touch min-w-touch items-center justify-center text-sm text-ink-600 transition-colors duration-[120ms] active:bg-surface-2">
          ← 首页
        </Link>
        <h1 className="text-base font-semibold text-ink-900">
          昨夜摘机
          <PlaceholderBadge />
        </h1>
        <Link href={`/handoff?sessionId=${encodeURIComponent(sessionId)}`} className="inline-flex min-h-touch min-w-touch items-center justify-center text-sm text-ink-600 transition-colors duration-[120ms] active:bg-surface-2">
          转人工
        </Link>
      </header>

      {error ? (
        <StateBlock
          kind="degraded"
          text={error}
          action={{ label: '去对话', href: `/chat?sessionId=${encodeURIComponent(sessionId)}` }}
          secondaryAction={{ label: '转人工', href: `/handoff?sessionId=${encodeURIComponent(sessionId)}` }}
        />
      ) : null}

      {state && state.nights.length > 0 ? (
        <div className="flex flex-wrap gap-1">
          {[...state.nights].reverse().map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => void load(d)}
              className={`inline-flex min-h-touch items-center rounded-control border px-2 text-meta ${
                d === night ? 'border-brand-700 text-ink-900' : 'border-line text-ink-600'
              } transition-colors duration-[120ms] active:bg-surface-2`}
            >
              {d.slice(5)}
            </button>
          ))}
        </div>
      ) : null}

      {!state && !error ? (
        <div className="space-y-2" aria-busy="true">
          <div className="h-20 animate-pulse rounded-card bg-surface-2" />
          <div className="h-16 animate-pulse rounded-card bg-surface-2" />
        </div>
      ) : null}

      {state && (!state.view.triggered || state.empty) ? (
        <StateBlock
          kind="empty"
          text="这一夜没有达到摘机承接的条件；可以切换日期看其他夜。"
          action="看昨夜摘要"
          onAction={() => {
            window.location.href = '/reports/morning'
          }}
          secondaryAction={{ label: '去对话', href: `/chat?sessionId=${encodeURIComponent(sessionId)}` }}
        />
      ) : null}

      {view && view.triggered ? (
        <>
          <section className="rounded-card border border-line bg-surface p-4">
            <p className="text-meta text-ink-600">{night ?? '最近一夜'} 夜间记录</p>
            <p className="mt-1 text-sm font-medium text-ink-900">{view.fact}</p>
            <p className="mt-1 text-sm text-ink-600">{view.tone}</p>
            {view.consecutiveLowNights > 1 ? (
              <p className="mt-1 text-meta text-ink-600">
                已连续 {view.consecutiveLowNights} 晚戴得不久
                {view.handoffCandidate ? '，可以找人工一起看看。' : '。'}
              </p>
            ) : null}
          </section>

          <section className="rounded-card border border-line bg-surface p-4">
            <h2 className="text-sm font-medium text-ink-700">昨晚主要是哪一步不顺</h2>
            <div className="mt-2 grid grid-cols-[repeat(auto-fit,minmax(6.5rem,1fr))] gap-2">
              {(Object.keys(DISCONNECT_REASONS) as DisconnectReason[]).map((reason) => (
                <button
                  key={reason}
                  type="button"
                  disabled={loading}
                  onClick={() => void choose(reason)}
                  className={`min-h-touch rounded-control border px-2 text-sm ${
                    view.reason === reason ? 'border-brand-700 text-ink-900' : 'border-line-strong text-ink-700'
                  } disabled:opacity-50 transition-colors duration-[120ms] active:bg-surface-2`}
                >
                  {DISCONNECT_REASONS[reason]}
                </button>
              ))}
            </div>
            {view.improvement ? (
              <div className="mt-3 rounded-card border border-line bg-canvas p-3">
                <p className="text-meta text-ink-600">今晚只改这一件</p>
                <p className="mt-1 text-sm text-ink-900">{view.improvement}</p>
              </div>
            ) : (
              <p className="mt-2 text-meta text-ink-600">选一个最接近的原因，我只给一条改进。</p>
            )}
          </section>

          {handoff ? (
            <div className="rounded-card border border-watch-700/40 bg-watch-50 p-3 text-sm text-watch-700">
              <p>{handoff.notice}</p>
              <Link
                href={`/handoff?sessionId=${encodeURIComponent(sessionId)}&ticket=${encodeURIComponent(handoff.id)}`}
                className="mt-2 inline-flex min-h-touch items-center rounded-control border border-watch-700/50 px-3 text-sm transition-colors duration-[120ms] active:bg-watch-700/10"
              >
                查看并确认转人工
              </Link>
            </div>
          ) : null}

          <div className="flex flex-wrap gap-2">
            <Link
              href="/prewear"
              className="inline-flex min-h-touch items-center rounded-control bg-brand-700 px-4 text-sm text-white transition-colors duration-[120ms] active:bg-brand-800"
            >
              今晚换一种方式开始
            </Link>
            <Link
              href={`/handoff?sessionId=${encodeURIComponent(sessionId)}`}
              className="inline-flex min-h-touch items-center rounded-control border border-line-strong px-4 text-sm text-ink-700 transition-colors duration-[120ms] active:bg-surface-2"
            >
              找人工
            </Link>
            <Link
              href="/"
              className="inline-flex min-h-touch items-center rounded-control border border-line-strong px-4 text-sm text-ink-700 transition-colors duration-[120ms] active:bg-surface-2"
            >
              暂不需要
            </Link>
          </div>

          {view.disclaimers.length > 0 ? (
            <p className="whitespace-pre-line text-meta text-ink-600">
              {(view.disclaimers as DisclaimerId[]).map((id) => disclaimerText(id)).join('\n')}
            </p>
          ) : null}
        </>
      ) : null}

      <p className="text-meta text-ink-600">
        只看现象、不评价；连续 3 晚戴得不久会生成人工随访单草稿，提交前需要你确认。
      </p>
      <Disclaimer text={disclaimerText('SA-1')} />
    </main>
  )
}
