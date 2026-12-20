'use client'

import { useEffect, useId, useState } from 'react'
import Link from 'next/link'
import { AppBar, AppBarAction } from '@/components/AppBar'
import { Disclaimer } from '@/components/Disclaimer'
import { PlaceholderBadge } from '@/components/PlaceholderBadge'
import { StateBlock } from '@/components/cards'
import { disclaimerText } from '@/lib/guard/disclaimers'
import {
  buildUsingCorrection,
  correctionSentences,
  visibleEvents,
  type LiveEvent,
  type UsingCorrection,
} from '@/lib/live/using-correction'

interface UsingPayload {
  online: boolean
  device: { model: string; firmware: string } | null
  events: LiveEvent[]
  ruleVersion: string
}

/**
 * PG-10 使用当下纠错（FR-PREP-11，AA-2，AC-26）。
 * 一条即时纠正 + 「解决了吗」二选一；未解决给自查清单与转人工。
 * 夜间只保留最近一条事件、只出短句，不打断；设备未连接走无数据版。
 * 事件流为「示例数据，待审核」。
 */
export default function UsingPage() {
  const reactId = useId()
  const [sessionId] = useState(() => `s-using-${reactId.replace(/[^a-zA-Z0-9]/g, '')}`)
  const [data, setData] = useState<UsingPayload | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  /** null：还没回答；resolved：已解决；open：还没解决（展开自查） */
  const [result, setResult] = useState<'resolved' | 'open' | null>(null)
  const [night, setNight] = useState(false)

  function load() {
    setError(null)
    fetch('/api/live/using')
      .then(async (res) => {
        const d = await res.json()
        if (!res.ok) throw new Error('加载失败')
        setData(d as UsingPayload)
      })
      .catch(() => setError('这次没加载出来，可以稍后再试。'))
  }

  useEffect(() => {
    load()
    const hour = new Date().getHours()
    setNight(hour >= 23 || hour < 6)
  }, [])

  const events = data ? visibleEvents(night) : []
  const current = events.find((e) => e.id === selectedId) ?? events[0] ?? null
  const correction: UsingCorrection | null = current ? buildUsingCorrection(current.kind) : null

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-4 px-4 py-6">
      <AppBar
        title="使用中"
        backHref="/"
        backLabel="首页"
        right={
          <AppBarAction href={`/handoff?sessionId=${encodeURIComponent(sessionId)}`} label="转人工">
            转人工
          </AppBarAction>
        }
      />

      {night ? (
        <p className="rounded-card border border-night-line bg-night-bg p-3 text-body-sm text-night-text">
          夜间只给一句纠正和一个动作，不展开解释。
        </p>
      ) : (
        <p className="text-meta text-ink-600">
          设备运行中会在这里给一条即时纠正；只讲现在能做的动作，不涉及治疗参数。
        </p>
      )}

      {error ? (
        <StateBlock
          kind="degraded"
          text={error}
          action={{ label: '重试', onClick: load }}
          secondaryAction={{ label: '转人工', href: `/handoff?sessionId=${encodeURIComponent(sessionId)}` }}
        />
      ) : null}

      {!data && !error ? (
        <div className="space-y-2" aria-busy="true">
          <div className="h-20 animate-pulse rounded-card bg-surface-2" />
          <div className="h-24 animate-pulse rounded-card bg-surface-2" />
        </div>
      ) : null}

      {data && !data.online ? (
        <StateBlock
          kind="empty"
          text="设备还没有连上，先完成配对再看今晚的使用情况。"
          action={{ label: '去配对', href: '/setup' }}
          secondaryAction={{ label: '夜间不舒服', href: '/night' }}
        />
      ) : null}

      {data?.online ? (
        <>
          <section className="rounded-card border border-line bg-surface p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-heading text-ink-900">
                今晚的异常事件
                <PlaceholderBadge />
              </h2>
              <span className="text-meta text-ink-600">
                {data.device ? data.device.model : '设备已连接'}
                {night ? ' · 夜间只显示最近一条' : ''}
              </span>
            </div>
            <ul className="mt-2 space-y-2">
              {events.map((event) => (
                <li key={event.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedId(event.id)
                      setResult(null)
                    }}
                    className={`flex min-h-touch w-full items-center justify-between gap-2 rounded-control border px-3 py-2 text-left text-sm ${
                      current?.id === event.id ? 'border-brand-700 text-ink-900' : 'border-line text-ink-700'
                    } transition-colors duration-[120ms] active:bg-surface-2`}
                  >
                    <span>
                      <span className="tabular-nums text-ink-600">{event.at}</span> {event.label}
                    </span>
                    <span className="text-meta text-ink-600">{event.confirmed ? '已确认' : '待核实'}</span>
                  </button>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-meta text-ink-600">示例数据，待审核；当前演示版本暂不显示实时波形。</p>
          </section>

          {correction ? (
            <section className="rounded-card border border-line bg-surface p-4">
              <p className="text-body-sm text-ink-600">
                {current?.at} · {current?.label}
              </p>
              {(night ? correctionSentences(correction) : [correction.headline, correction.action]).map((line) => (
                <p key={line} className="mt-2 text-body text-ink-900">
                  {line}
                </p>
              ))}

              {result === null ? (
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setResult('resolved')}
                    className="min-h-touch rounded-control bg-brand-700 px-4 text-sm text-white transition-colors duration-[120ms] active:bg-brand-800"
                  >
                    已解决
                  </button>
                  <button
                    type="button"
                    onClick={() => setResult('open')}
                    className="min-h-touch rounded-control border border-line-strong px-4 text-sm text-ink-700 transition-colors duration-[120ms] active:bg-surface-2"
                  >
                    还没解决
                  </button>
                </div>
              ) : result === 'resolved' ? (
                <div className="mt-3 rounded-card border border-good-700/40 bg-good-50 p-3 text-sm text-good-700">
                  <p>{correction.resolvedText}</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Link
                      href="/reports/morning"
                      className="min-h-touch rounded-control border border-line-strong px-3 py-2 text-sm text-ink-700 transition-colors duration-[120ms] active:bg-surface-2"
                    >
                      明早看摘要
                    </Link>
                    <Link
                      href={`/chat?sessionId=${encodeURIComponent(sessionId)}`}
                      className="min-h-touch rounded-control border border-line-strong px-3 py-2 text-sm text-ink-700 transition-colors duration-[120ms] active:bg-surface-2"
                    >
                      再问一句
                    </Link>
                  </div>
                </div>
              ) : (
                <div className="mt-3">
                  <p className="text-body-sm font-medium text-ink-900">照着自查一下：</p>
                  <ul className="mt-1 space-y-1 text-body-sm text-ink-700">
                    {correction.checklist.map((item) => (
                      <li key={item}>· {item}</li>
                    ))}
                  </ul>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Link
                      href="/prewear"
                      className="min-h-touch rounded-control border border-line-strong px-3 py-2 text-sm text-ink-700 transition-colors duration-[120ms] active:bg-surface-2"
                    >
                      看佩戴卡点
                    </Link>
                    <Link
                      href={`/handoff?sessionId=${encodeURIComponent(sessionId)}`}
                      className="min-h-touch rounded-control bg-brand-700 px-3 py-2 text-sm text-white transition-colors duration-[120ms] active:bg-brand-800"
                    >
                      转人工
                    </Link>
                  </div>
                </div>
              )}
            </section>
          ) : (
            <StateBlock
              kind="empty"
              text="今晚还没有需要纠正的事件，设备运行中。"
              action={{ label: '睡前清单', href: '/readiness' }}
              secondaryAction={{ label: '问助手', href: '/chat' }}
            />
          )}
        </>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <Link href="/readiness" className="min-h-touch rounded-control border border-line-strong px-3 py-2 text-sm transition-colors duration-[120ms] active:bg-surface-2">
          睡前清单
        </Link>
        <Link href="/disconnect" className="min-h-touch rounded-control border border-line-strong px-3 py-2 text-sm transition-colors duration-[120ms] active:bg-surface-2">
          昨夜中断
        </Link>
        {/* 白天不出现夜间入口，避免把日间用户带进夜间通道 */}
        {night ? (
          <Link href="/night" className="min-h-touch rounded-control border border-line-strong px-3 py-2 text-sm transition-colors duration-[120ms] active:bg-surface-2">
            夜间不舒服
          </Link>
        ) : null}
      </div>

      <Disclaimer text={disclaimerText('SA-1')} />
    </main>
  )
}
