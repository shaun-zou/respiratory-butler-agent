'use client'

import { useEffect, useState } from 'react'
import { AppBar, AppBarAction } from '@/components/AppBar'
import { TrendChart } from '@/components/TrendChart'
import { WeeklyComparisonCard } from '@/components/WeeklyComparisonCard'
import { PlaceholderBadge } from '@/components/PlaceholderBadge'
import { StateBlock } from '@/components/cards'
import { fetchJson, isSlowLoad } from '@/lib/ui/fetch'
import type { WeeklyReportPayload } from '@/lib/reports/weekly'
import type { WeeklyComparisonPayload } from '@/lib/reports/comparison'

export default function ReportsPage() {
  const [report, setReport] = useState<WeeklyReportPayload | null>(null)
  const [comparison, setComparison] = useState<WeeklyComparisonPayload | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [comparisonError, setComparisonError] = useState<string | null>(null)

  function load() {
    setError(null)
    setComparisonError(null)
    // 周报与对比基线并行读取，互不阻塞：对比失败只降级本卡，不影响周报正文
    Promise.allSettled([
      fetchJson<WeeklyReportPayload>('/api/reports/weekly'),
      fetchJson<{ empty: boolean; comparison: WeeklyComparisonPayload }>(
        '/api/reports/weekly/comparison?surface=weekly',
      ),
    ]).then(([weekly, compared]) => {
      if (weekly.status === 'fulfilled') setReport(weekly.value)
      else setError(isSlowLoad(weekly.reason) ? '弱网' : '无法加载周报')

      if (compared.status === 'fulfilled') setComparison(compared.value.comparison)
      else setComparisonError(isSlowLoad(compared.reason) ? '弱网' : '无法加载对比基线')
    })
  }

  useEffect(() => {
    load()
  }, [])

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-4 px-4 py-6">
      <AppBar
        title="周报"
        badge={<PlaceholderBadge />}
        backHref="/"
        backLabel="首页"
        right={
          <AppBarAction href="/reports/trace?scope=weekly" label="依据">
            依据
          </AppBarAction>
        }
      />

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

          {/* FE-05：对比基线只消费 BE-03 契约；人群不可用时只展示自身历史并标注 */}
          {comparison ? <WeeklyComparisonCard comparison={comparison} /> : null}
          {comparisonError ? (
            <StateBlock
              kind="degraded"
              text={
                comparisonError === '弱网'
                  ? '网络有点慢，对比基线等恢复后再读一次。'
                  : '对比基线这次没加载出来，可以稍后再试。'
              }
              action={{ label: '重试', onClick: load }}
            />
          ) : null}

          <footer className="border-t border-line pt-2 text-meta text-ink-600">
            <p>计算方式 {report.ruleVersion} · 有 {report.sampleNights} 个夜晚可用</p>
            <p>图表标题即结论；颜色之外同时用 ✓ / ! 与文字标注，不依赖颜色区分。</p>
          </footer>
        </>
      ) : null}
    </main>
  )
}
