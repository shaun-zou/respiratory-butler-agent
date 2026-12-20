'use client'

import { Suspense, useEffect, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { PlaceholderBadge } from '@/components/PlaceholderBadge'
import { StateBlock, Section } from '@/components/cards'
import type { TraceBundle } from '@/lib/kb/evidence'

type Scope = 'morning' | 'weekly' | 'metric'

interface TracePayload extends TraceBundle {
  empty: boolean
  targetNight: string | null
  /** C/D 级夜不出结论时的原因说明 */
  reason?: string | null
}

const BACK: Record<Scope, { href: string; label: string }> = {
  morning: { href: '/reports/morning', label: '晨间摘要' },
  weekly: { href: '/reports', label: '周报' },
  metric: { href: '/reports/metric?m=ahi', label: '指标详情' },
}

function TraceInner() {
  const params = useSearchParams()
  const scopeParam = params.get('scope') ?? 'morning'
  const scope: Scope = scopeParam === 'weekly' || scopeParam === 'metric' ? scopeParam : 'morning'
  const metric = params.get('m') ?? 'ahi'
  const [data, setData] = useState<TracePayload | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const query = scope === 'metric' ? `?scope=metric&m=${encodeURIComponent(metric)}` : `?scope=${scope}`
    fetch(`/api/reports/trace${query}`)
      .then(async (res) => {
        const d = await res.json()
        if (!res.ok) throw new Error('加载失败')
        setData(d as TracePayload)
      })
      .catch(() => setError('依据暂时不可用，可以稍后再试。'))
  }, [scope, metric])

  const back = scope === 'metric' ? { href: `/reports/metric?m=${metric}`, label: '指标详情' } : BACK[scope]

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-4 px-4 py-6">
      <header className="flex items-center justify-between">
        <Link href={back.href} className="inline-flex min-h-touch min-w-touch items-center justify-center text-sm text-ink-600 transition-colors duration-[120ms] active:bg-surface-2">
          ← {back.label}
        </Link>
        <h1 className="text-base font-semibold text-ink-900">
          依据
          <PlaceholderBadge />
        </h1>
        <Link href="/" className="inline-flex min-h-touch min-w-touch items-center justify-center text-sm text-ink-600 transition-colors duration-[120ms] active:bg-surface-2">
          首页
        </Link>
      </header>

      {error ? <StateBlock kind="degraded" text={error} /> : null}

      {!data && !error ? (
        <div className="space-y-2" aria-busy="true">
          <div className="h-24 animate-pulse rounded-card bg-surface-2" />
          <div className="h-32 animate-pulse rounded-card bg-surface-2" />
        </div>
      ) : null}

      {data && data.empty ? (
        <StateBlock kind="empty" text="还没有可溯源的夜间数据，先完成一次佩戴与上报。" action="去配对" />
      ) : null}

      {data && !data.empty ? (
        <>
          <p className="text-meta text-ink-600">{data.scopeNote}</p>

          {data.reason ? (
            <p className="rounded-card border border-line bg-canvas p-3 text-sm text-ink-700">{data.reason}</p>
          ) : null}

          {data.noRefs && !data.reason ? (
            <section className="rounded-card border border-watch-700/40 bg-watch-50 p-4">
              <p className="text-sm font-medium text-watch-700">{data.note}</p>
              <p className="mt-1 text-meta text-watch-700">
                当前没有可引用的依据，这条结论先不展示；也不借用旧文案。
              </p>
              <Link href="/chat?q=这个结论的依据是什么" className="mt-2 inline-flex min-h-touch items-center rounded-control border border-watch-700/50 px-3 text-sm text-watch-700 transition-colors duration-[120ms] active:bg-watch-700/10">
                去对话追问
              </Link>
            </section>
          ) : (
            <Section
              title={
                <>
                  依据条目（{data.refs.length}）<PlaceholderBadge />
                </>
              }
            >
              <ul className="space-y-2">
                {data.refs.map((ref) => (
                  <li key={ref.kbId} className="rounded-card border border-line p-2">
                    <p className="text-sm text-ink-900">
                      <span className="mr-1 rounded-full bg-surface-2 px-1 text-meta text-ink-600">{ref.sourceLevel}</span>
                      {ref.kbId} · {ref.title}
                    </p>
                    <p className="mt-1 text-meta text-ink-600">
                      版本 {ref.version} · 来源 {ref.source} · 复审日 {ref.reviewDueDate}
                    </p>
                    <p className="mt-1 text-meta text-ink-600">适用范围：{ref.applicable.join('、')}</p>
                    <p className="mt-1 text-sm text-ink-700">{ref.plain}</p>
                  </li>
                ))}
              </ul>
            </Section>
          )}

          <Section title="数据范围与计算方式">
            <dl className="space-y-1 text-meta text-ink-600">
              <div className="flex justify-between gap-2">
                <dt>数据来源</dt>
                <dd>{data.data.device ?? '未上报'}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt>取数区间</dt>
                <dd>
                  {data.data.rangeFrom ?? '—'} 至 {data.data.rangeTo ?? '—'}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt>有数据的夜晚</dt>
                <dd>{data.data.sampleNights} 晚</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt>最近上报</dt>
                <dd>
                  {data.data.lastUpdate
                    ? new Date(data.data.lastUpdate).toLocaleString('zh-CN', { hour12: false })
                    : '未上报'}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt>计算方式版本</dt>
                <dd>{data.data.ruleVersion}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt>生成时间</dt>
                <dd>{new Date(data.data.generatedAt).toLocaleString('zh-CN', { hour12: false })}</dd>
              </div>
            </dl>
            <p className="mt-2 text-meta text-ink-600">{data.data.caliberNote}</p>
          </Section>

          {!data.complete && !data.reason ? (
            <section className="rounded-card border border-action-700/40 bg-action-50 p-4 text-sm text-action-700">
              以下信息缺失，这条结论先不展示：{data.missing.join('、')}。
            </section>
          ) : data.complete ? (
            <p className="rounded-card border border-good-700/40 bg-good-50 p-3 text-meta text-good-700">
              依据、数据范围与计算方式都已齐全。
            </p>
          ) : null}

          <p className="text-meta text-ink-600">
            计算方式更新后，历史报告保留生成时的计算方式，不追溯改写，也不跨版本连线。
          </p>
        </>
      ) : null}

      <Link
        href={back.href}
        className="inline-flex min-h-touch items-center rounded-control border border-line-strong px-3 text-center text-sm text-ink-700 transition-colors duration-[120ms] active:bg-surface-2"
      >
        返回{back.label}
      </Link>
    </main>
  )
}

export default function TracePage() {
  return (
    <Suspense fallback={<p className="p-4 text-sm text-ink-600">加载中…</p>}>
      <TraceInner />
    </Suspense>
  )
}
