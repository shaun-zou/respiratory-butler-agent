import type { ReactNode } from 'react'
import type { ConclusionGrade } from '@/lib/types'
import { GradeChip } from '@/components/GradeChip'
import { PlaceholderBadge } from '@/components/PlaceholderBadge'

export { StateBlock } from '@/components/StateBlock'
export type { StateBlockKind, StateBlockProps, StateAction } from '@/components/StateBlock'

/**
 * 摘要卡（WF-01 首页 / WF-03 报告，设计规范 §7.3）。
 * 3 核心指标 + 1 句结论 + 主行动 + 溯源入口；数值用 display token，不写 0 冒充缺失。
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
  grade,
  gradeLabel,
}: {
  title: string
  metrics: Array<{ label: string; value: string }>
  conclusion: string
  primaryAction: string
  onPrimary?: () => void
  onTrace?: () => void
  sampleNote?: string
  isPlaceholder?: boolean
  /** 三档结论由规则引擎给出，前端不重算 */
  grade?: ConclusionGrade | null
  gradeLabel?: string | null
}) {
  return (
    <section className="rounded-card border border-line bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <h2 className="text-heading text-ink-700">
          {title}
          {isPlaceholder ? <PlaceholderBadge /> : null}
        </h2>
        {sampleNote ? <span className="text-meta text-ink-600">{sampleNote}</span> : null}
      </div>

      {/* auto-fit：系统字号 1.5 倍 / 320 宽时自动 2+1 或单列，不横向滚动（§8.2） */}
      <div className="mt-3 grid grid-cols-[repeat(auto-fit,minmax(6.5rem,1fr))] gap-2">
        {metrics.map((m) => (
          <div key={m.label}>
            <p className="text-display tabular-nums text-ink-900">{m.value}</p>
            <p className="text-meta text-ink-600">{m.label}</p>
          </div>
        ))}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {grade ? <GradeChip grade={grade} label={gradeLabel} /> : null}
        <p className="text-body text-ink-900">{conclusion}</p>
      </div>

      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={onPrimary}
          className="inline-flex min-h-touch items-center rounded-control bg-brand-700 px-4 text-body-sm font-medium text-white hover:bg-brand-800"
        >
          {primaryAction}
        </button>
        {onTrace ? (
          <button
            type="button"
            onClick={onTrace}
            className="inline-flex min-h-touch items-center rounded-control border border-line-strong px-4 text-body-sm text-ink-700"
          >
            依据
          </button>
        ) : null}
      </div>
    </section>
  )
}

/** 页脚三件套：统计区间 + 样本晚数、最近上报时间、规则版本（缺一不发布） */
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
    <footer className="mt-4 border-t border-line pt-2 text-meta text-ink-600">
      <p>
        统计区间 {window} · {nights} 晚
      </p>
      <p>
        最近更新 {lastUpdate} · 口径 {ruleVersion}
      </p>
    </footer>
  )
}

/**
 * 分区（首页「今夜待办」「快捷提问」等）：标题统一走 heading 令牌（字号 + 字重 + 行高），
 * 可选一行说明用 meta 令牌；纵向排布，320 宽与 1.5 倍字号下自动换行不溢出（§7.1/§8.2）。
 */
export function Section({
  title,
  desc,
  children,
}: {
  title: ReactNode
  /** 可选一行说明，与标题同层级排布 */
  desc?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="mt-5 first:mt-0">
      <div className="flex min-w-0 flex-col gap-1">
        <h3 className="text-heading text-ink-900">{title}</h3>
        {desc ? <p className="text-meta text-ink-600">{desc}</p> : null}
      </div>
      <div className="mt-2 min-w-0 text-body-sm text-ink-900">{children}</div>
    </section>
  )
}
