'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { TrendChart } from '@/components/TrendChart'
import { PlaceholderBadge } from '@/components/PlaceholderBadge'
import { StateBlock } from '@/components/cards'
import { fetchJson, isSlowLoad } from '@/lib/ui/fetch'
import type { WeeklyReportPayload } from '@/lib/reports/weekly'

export default function ReportsPage() {
  const [report, setReport] = useState<WeeklyReportPayload | null>(null)
  const [error, setError] = useState<string | null>(null)

  function load() {
    setError(null)
    fetchJson<WeeklyReportPayload>('/api/reports/weekly')
      .then((d) => setReport(d))
      .catch((e) => setError(isSlowLoad(e) ? '弱网' : '无法加载周报'))
  }

  useEffect(() => {
    load()
  }, [])

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-4 px-4 py-6">
      <header className="flex items-center justify-between">
        <h1 className="text-xl font-semibold text-ink-900">
          周报
          <PlaceholderBadge />
        </h1>
        <div className="flex flex-wrap gap-3 text-sm text-ink-600">
          <Link href="/reports/trace?scope=weekly" className="inline-flex min-h-touch min-w-touch items-center justify-center transition-colors duration-[120ms] active:bg-surface-2">
            依据
          </Link>
          <Link href="/" className="inline-flex min-h-touch min-w-touch items-center justify-center transition-colors duration-[120ms] active:bg-surface-2">
            回首页
          </Link>
        </div>
      </header>

      {error ? (
        <StateBlock
          kind="degraded"
          text={error === '弱网' ? '网络有点慢，等恢复后我再读一次。' : '这次没加载出来，可以稍后再试。'}
          action={{ label: '重试', onClick: load }}
          secondaryAction={{ label: '去对话', href: '/chat' }}
        />
      ) : null}
      {!report && !error ? (
        <div className="space-y-2" aria-busy="true" aria-label="正在读取周报">
          <div className="h-20 animate-pulse rounded-card bg-surface-2" />
          <div className="h-40 animate-pulse rounded-card bg-surface-2" />
        </div>
      ) : null}

      {report ? (
        <>
          <section className="rounded-card border border-line bg-surface p-4 text-sm text-ink-700">
            <p>
              数据范围 {report.window.from || '—'}
              {report.window.to && report.window.to !== report.window.from ? ` 至 ${report.window.to}` : ''}｜有{' '}
              {report.sampleNights} 个夜晚可用
            </p>
            <ul className="mt-2 space-y-1">
              {report.lines.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
            {report.adjustments.length > 0 ? (
              <p className="mt-2 text-ink-900">改一件事：{report.adjustments.join(' ')}</p>
            ) : null}
          </section>

          {report.charts.map((chart) => (
            <TrendChart key={chart.key} chart={chart} />
          ))}

          <footer className="border-t border-line pt-2 text-meta text-ink-600">
            <p>计算方式 {report.ruleVersion} · 有 {report.sampleNights} 个夜晚可用</p>
            <p>图表标题即结论；颜色之外同时用 ✓ / ! 与文字标注，不依赖颜色区分。</p>
          </footer>
        </>
      ) : null}
    </main>
  )
}
