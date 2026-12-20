'use client'

import { useEffect, useId, useState } from 'react'
import Link from 'next/link'
import { Disclaimer } from '@/components/Disclaimer'
import { PlaceholderBadge } from '@/components/PlaceholderBadge'
import { StateBlock } from '@/components/cards'
import { disclaimerText } from '@/lib/guard/disclaimers'
import type { PrewearAnswerView, PrewearCard } from '@/lib/scenarios/prewear-view'

/**
 * PG-08 佩戴前卡点（FR-PREP-03/04/10/11，AA-2，AC-26）。
 * 漏气 / 憋闷 / 口干 / 面罩压迫四类，每类 1 主行动 + 1 备选，单条 ≤3 句且不含参数数值。
 */
export default function PrewearPage() {
  const reactId = useId()
  const [sessionId] = useState(() => `s-prewear-${reactId.replace(/[^a-zA-Z0-9]/g, '')}`)
  const [topics, setTopics] = useState<PrewearCard[]>([])
  const [answer, setAnswer] = useState<PrewearAnswerView | null>(null)
  const [loading, setLoading] = useState(true)
  const [pending, setPending] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  function load() {
    setError(null)
    setLoading(true)
    fetch('/api/prewear')
      .then(async (res) => {
        const data = await res.json()
        if (!res.ok) throw new Error('加载失败')
        setTopics(data.topics as PrewearCard[])
      })
      .catch(() => setError('这次没加载出来，可以稍后再试。'))
      .finally(() => setLoading(false))
  }

  useEffect(() => {
    load()
  }, [])

  async function choose(topic: string) {
    setPending(topic)
    setError(null)
    try {
      const res = await fetch('/api/prewear', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ topic, sessionId }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error('这次没答上来')
      setAnswer(data.answer as PrewearAnswerView)
    } catch {
      setError('这次没生成好，可以换一类再问。')
    } finally {
      setPending(null)
    }
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-4 px-4 py-6">
      <header className="flex items-center justify-between">
        <Link href="/" className="inline-flex min-h-touch min-w-touch items-center justify-center text-sm text-ink-600 transition-colors duration-[120ms] active:bg-surface-2">
          ← 首页
        </Link>
        <h1 className="text-base font-semibold text-ink-900">
          佩戴前卡点
          <PlaceholderBadge />
        </h1>
        <Link
          href={`/handoff?sessionId=${encodeURIComponent(sessionId)}`}
          className="inline-flex min-h-touch min-w-touch items-center justify-center text-sm text-ink-600 transition-colors duration-[120ms] active:bg-surface-2"
        >
          转人工
        </Link>
      </header>

      {error ? (
        <StateBlock
          kind="degraded"
          text={error}
          action={{ label: '重试', onClick: load }}
          secondaryAction={{ label: '转人工', href: `/handoff?sessionId=${encodeURIComponent(sessionId)}` }}
        />
      ) : null}
      {loading ? (
        <div className="space-y-2" aria-busy="true">
          <div className="h-16 animate-pulse rounded-card bg-surface-2" />
          <div className="h-16 animate-pulse rounded-card bg-surface-2" />
        </div>
      ) : null}

      {!loading && topics.length === 0 && !error ? (
        <StateBlock kind="empty" text="暂时没有可用的卡点条目，可以直接在对话里描述你的情况。" action="去对话" />
      ) : null}

      {topics.length > 0 ? (
        <section className="rounded-card border border-line bg-surface p-4">
          <h2 className="text-sm font-medium text-ink-700">今晚卡在哪一步</h2>
          <div className="mt-2 grid grid-cols-2 gap-2">
            {topics.map((topic) => (
              <button
                key={topic.topic}
                type="button"
                disabled={pending !== null}
                onClick={() => void choose(topic.topic)}
                className={`min-h-touch rounded-control border px-3 text-sm ${
                  answer?.topic === topic.topic
                    ? 'border-brand-700 text-ink-900'
                    : 'border-line-strong text-ink-700'
                } disabled:opacity-50 transition-colors duration-[120ms] active:bg-surface-2`}
              >
                {topic.label}
              </button>
            ))}
          </div>
          <p className="mt-2 text-meta text-ink-600">
            回答只给今晚能做的动作，不涉及治疗参数；单条不超过 3 句。
          </p>
        </section>
      ) : null}

      {!answer && topics.length > 0 ? (
        <StateBlock kind="empty" text="先选一类卡点，我给你一条主行动和一条备选。" />
      ) : null}

      {answer ? (
        <section className="rounded-card border border-line bg-surface p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-medium text-ink-700">{answer.label}</h2>
            <span className="text-meta text-ink-600">{answer.sentences} 句</span>
          </div>
          <p className="mt-2 text-sm font-medium text-ink-900">{answer.conclusion}</p>
          <div className="mt-2 space-y-2 text-sm text-ink-700">
            <p>
              <span className="text-ink-600">主行动：</span>
              {answer.primary}
            </p>
            <p>
              <span className="text-ink-600">备选：</span>
              {answer.fallback}
            </p>
          </div>
          <p className="mt-2 text-meta text-ink-600">
            {answer.requiresHandoff ? '建议人工协助' : '按上面的动作先试一晚'}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setAnswer(null)}
              className="min-h-touch rounded-control bg-brand-700 px-4 text-sm text-white transition-colors duration-[120ms] active:bg-brand-800"
            >
              照这个做
            </button>
            <Link
              href={`/handoff?sessionId=${encodeURIComponent(sessionId)}`}
              className="inline-flex min-h-touch items-center rounded-control border border-line-strong px-4 text-sm text-ink-700 transition-colors duration-[120ms] active:bg-surface-2"
            >
              还是不舒服，找人工
            </Link>
            <Link
              href="/chat?q=面罩戴久了有压痕怎么办"
              className="inline-flex min-h-touch items-center rounded-control border border-line-strong px-4 text-sm text-ink-700 transition-colors duration-[120ms] active:bg-surface-2"
            >
              再问问
            </Link>
          </div>
          {answer.disclaimers.length > 0 ? (
            <p className="mt-3 whitespace-pre-line text-meta text-ink-600">
              {answer.disclaimers.map((id) => disclaimerText(id)).join('\n')}
            </p>
          ) : null}
        </section>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <Link href="/using" className="min-h-touch rounded-control border border-line-strong px-3 py-2 text-sm transition-colors duration-[120ms] active:bg-surface-2">
          使用中纠错
        </Link>
        <Link href="/readiness" className="min-h-touch rounded-control border border-line-strong px-3 py-2 text-sm transition-colors duration-[120ms] active:bg-surface-2">
          睡前清单
        </Link>
      </div>

      <Disclaimer text={disclaimerText('SA-1')} />
    </main>
  )
}
