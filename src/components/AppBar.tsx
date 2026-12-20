import Link from 'next/link'
import type { ReactNode } from 'react'

/**
 * 顶栏（UI-2，设计规范 §4.1/§7.3）。
 *
 * 48pt 高：返回（44×44 触控）/ 标题 / 右 action（最多 1 个）。
 * 夜间极简态只显示「夜间」+ 时间，不出现返回与更多入口；时间由调用方注入，
 * 便于测试固定时钟，不在组件内读系统时间。
 */
export interface AppBarProps {
  title: ReactNode
  backHref?: string
  backLabel?: string
  right?: ReactNode
  night?: boolean
  /** 夜间顶栏展示的时间，例如「23:40」；为空则不显示 */
  timeLabel?: string
}

export function AppBar({
  title,
  backHref,
  backLabel = '返回',
  right,
  night = false,
  timeLabel,
}: AppBarProps) {
  if (night) {
    return (
      <header className="flex min-h-topbar items-center justify-between border-b border-night-line bg-night-bg px-4 text-night-text">
        <span className="text-body-sm text-night-muted">夜间</span>
        {timeLabel ? (
          <span className="text-body-sm tabular-nums text-night-muted">{timeLabel}</span>
        ) : null}
      </header>
    )
  }

  return (
    <header className="sticky top-0 z-10 flex min-h-topbar items-center gap-2 border-b border-line bg-surface px-4">
      <div className="flex min-w-touch items-center">
        {backHref ? (
          <Link
            href={backHref}
            aria-label={backLabel}
            className="inline-flex min-h-touch min-w-touch items-center text-body-sm text-ink-600 transition-colors duration-[120ms] active:bg-surface-2"
          >
            ← {backLabel}
          </Link>
        ) : null}
      </div>
      <h1 className="min-w-0 flex-1 break-words text-center text-heading font-semibold text-ink-900">{title}</h1>
      <div className="flex min-w-touch items-center justify-end">{right}</div>
    </header>
  )
}

/** 顶栏右侧动作：44×44 触控区，最多 1 个（更多入口收进页面内「更多」） */
export function AppBarAction({
  href,
  label,
  children,
}: {
  href: string
  label: string
  children: ReactNode
}) {
  return (
    <Link
      href={href}
      aria-label={label}
      className="inline-flex min-h-touch min-w-touch items-center justify-end text-body-sm text-ink-600 transition-colors duration-[120ms] active:bg-surface-2"
    >
      {children}
    </Link>
  )
}
