import type { ReactNode } from 'react'
import { PlaceholderBadge } from '@/components/PlaceholderBadge'

/**
 * 摘要卡（WF-01 首页 / WF-03 报告）。
 * 3 核心指标 + 1 句结论 + 主行动 + 溯源入口。
 */
export function SummaryCard({
  title,
  metrics,
  conclusion,
  primaryAction,
  onPrimary,
  onTrace,
  sampleNote,
  isPlaceholder,
}: {
  title: string
  metrics: Array<{ label: string; value: string }>
  conclusion: string
  primaryAction: string
  onPrimary?: () => void
  onTrace?: () => void
  sampleNote?: string
  isPlaceholder?: boolean
}) {
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-medium text-slate-500">
          {title}
          {isPlaceholder ? <PlaceholderBadge /> : null}
        </h2>
        {sampleNote ? <span className="text-[12px] text-slate-400">{sampleNote}</span> : null}
      </div>

      <div className="mt-3 grid grid-cols-3 gap-2">
        {metrics.map((m) => (
          <div key={m.label}>
            <p className="text-[28px] font-semibold leading-tight text-slate-900">{m.value}</p>
            <p className="text-[12px] text-slate-500">{m.label}</p>
          </div>
        ))}
      </div>

      <p className="mt-3 text-sm text-slate-800">{conclusion}</p>

      <div className="mt-3 flex gap-2">
        <button
          type="button"
          onClick={onPrimary}
          className="min-h-[44px] rounded bg-slate-900 px-4 text-sm text-white"
        >
          {primaryAction}
        </button>
        {onTrace ? (
          <button
            type="button"
            onClick={onTrace}
            className="min-h-[44px] rounded border border-slate-300 px-4 text-sm text-slate-700"
          >
            依据
          </button>
        ) : null}
      </div>
    </section>
  )
}

/** 状态占位块：空 / 部分数据 / 降级 / 未开通 */
export function StateBlock({
  kind,
  text,
  action,
  onAction,
}: {
  kind: 'empty' | 'partial' | 'degraded' | 'unavailable'
  title?: string
  text: string
  action?: string
  onAction?: () => void
}) {
  const tone =
    kind === 'degraded'
      ? 'border-amber-300 bg-amber-50 text-amber-900'
      : kind === 'unavailable'
        ? 'border-slate-200 bg-slate-50 text-slate-500'
        : 'border-slate-200 bg-white text-slate-700'
  return (
    <div className={`rounded-lg border p-3 text-sm ${tone}`}>
      <p>{text}</p>
      {action ? (
        <button
          type="button"
          onClick={onAction}
          className="mt-2 min-h-[44px] rounded border border-slate-300 px-3 text-sm"
        >
          {action}
        </button>
      ) : null}
    </div>
  )
}

/** 页脚三件套：统计区间 + 样本晚数、最近上报时间、规则版本 */
export function ReportFooter({
  window,
  nights,
  lastUpdate,
  ruleVersion,
}: {
  window: string
  nights: number
  lastUpdate: string
  ruleVersion: string
}) {
  return (
    <footer className="mt-4 border-t border-slate-100 pt-2 text-[12px] text-slate-400">
      <p>
        统计区间 {window} · {nights} 晚
      </p>
      <p>
        最近更新 {lastUpdate} · 口径 {ruleVersion}
      </p>
    </footer>
  )
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-4">
      <h3 className="text-xs font-medium text-slate-400">{title}</h3>
      <div className="mt-1 text-sm text-slate-800">{children}</div>
    </section>
  )
}
