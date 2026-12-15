'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { TrendChart } from '@/components/TrendChart'
import { PlaceholderBadge } from '@/components/PlaceholderBadge'
import type { WeeklyReportPayload } from '@/lib/reports/weekly'

export default function ReportsPage() {
  const [report, setReport] = useState<WeeklyReportPayload | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    fetch('/api/reports/weekly')
      .then((r) => r.json())
      .then((d: WeeklyReportPayload) => setReport(d))
      .catch(() => setError('无法加载周报'))
  }, [])

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col gap-4 px-4 py-6">
      <header className="flex items-center justify-between">
        <h1 className="text-xl font-semibold text-ink-900">
          周报
          <PlaceholderBadge />
        </h1>
        <div className="flex gap-3 text-sm text-ink-500">
          <Link href="/reports/trace?scope=weekly">依据</Link>
          <Link href="/">回首页</Link>
        </div>
      </header>

      {error ? <p className="text-sm text-ink-700">{error}</p> : null}
      {!report && !error ? <p className="text-sm text-ink-500">加载中…</p> : null}

      {report ? (
        <>
          <section className="rounded-card border border-line bg-surface p-4 text-sm text-ink-700">
            <p>
              统计区间 {report.window.from || '—'}
              {report.window.to && report.window.to !== report.window.from ? ` 至 ${report.window.to}` : ''}｜有效样本{' '}
              {report.sampleNights} 晚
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
            <p>口径 {report.ruleVersion} · 有效样本 {report.sampleNights} 晚</p>
            <p>图表标题即结论；颜色之外同时用 ✓ / ! 与文字标注，不依赖颜色区分。</p>
          </footer>
        </>
      ) : null}
    </main>
  )
}
