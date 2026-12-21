/**
 * 周报正文（PG-04；FE-05 落点）。
 *
 * 从 `src/app/reports/page.tsx` 抽出的可渲染视图，便于在渲染层测试
 * 「图表 → 对比基线卡 → 对比降级 → 页脚」的顺序与降级不断供。
 * 不负责取数：周报与对比基线由页面并行读取后传入。
 */

import { TrendChart } from '@/components/TrendChart'
import { WeeklyComparisonCard } from '@/components/WeeklyComparisonCard'
import { StateBlock } from '@/components/StateBlock'
import type { WeeklyReportPayload } from '@/lib/reports/weekly'
import type { WeeklyComparisonPayload } from '@/lib/reports/comparison'
import type { ReactNode } from 'react'

export function ReportsBody({
  report,
  comparison,
  comparisonError,
  onRetry,
  followup,
}: {
  report: WeeklyReportPayload
  comparison: WeeklyComparisonPayload | null
  comparisonError: string | null
  onRetry: () => void
  /** M2-2 FE-06：报告内追问入口，由页面注入（渲染层测试可不传） */
  followup?: ReactNode
}) {
  return (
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
          action={{ label: '重试', onClick: onRetry }}
        />
      ) : null}

      {/* FE-06：报告内追问入口（在报告正文内，不新增推送、不出现月报 / 30 天入口） */}
      {followup ?? null}

      <footer className="border-t border-line pt-2 text-meta text-ink-600">
        <p>
          计算方式 {report.ruleVersion} · 有 {report.sampleNights} 个夜晚可用
        </p>
        <p>图表标题即结论；颜色之外同时用 ✓ / ! 与文字标注，不依赖颜色区分。</p>
      </footer>
    </>
  )
}
