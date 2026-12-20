import Link from 'next/link'
import type { ReactNode } from 'react'

/**
 * 顶栏（UI-2，设计规范 §4.1/§7.3）。
 *
 * 48pt 高：返回（44×44 触控）/ 标题 / 右 action（最多 1 个）。
 * 标题最多两行、超出省略；示例数据徽标通过 badge 传入，渲染在 h1 之外，
 * 顶栏最高 96px，1.5 倍字号下不被徽标撑高。
 * 夜间极简态只显示「夜间」+ 时间，不出现返回与更多入口；时间由调用方注入，
 * 便于测试固定时钟，不在组件内读系统时间。夜间标题保留一个 sr-only h1。
 */
export interface AppBarProps {
  title: ReactNode
  backHref?: string
  backLabel?: string
  right?: ReactNode
  night?: boolean
  /** 夜间顶栏展示的时间，例如「23:40」；为空则不显示 */
  timeLabel?: string
  /** 标题旁的示例数据徽标；放在 h1 外，避免标题行被徽标挤成多行 */
  badge?: ReactNode
}

export function AppBar({
  title,
  backHref,
  backLabel = '返回',
  right,
  night = false,
  timeLabel,
  badge,
}: AppBarProps) {
  if (night) {
    return (
      <header className="flex min-h-topbar items-center justify-between border-b border-night-line bg-night-bg px-4 text-night-text">
        {/* 夜间视觉仍是「夜间 + 时间」，但保留页面唯一 h1 供读屏与结构检查 */}
        <h1 className="sr-only">{title}</h1>
        <span className="text-body-sm text-night-muted">夜间</span>
        {timeLabel ? (
          <span className="text-body-sm tabular-nums text-night-muted">{timeLabel}</span>
        ) : null}
      </header>
    )
  }

  return (
    <header className="sticky top-0 z-10 flex max-h-[96px] min-h-topbar flex-col overflow-hidden border-b border-line bg-surface px-4">
      <div className="flex min-h-topbar w-full items-center gap-2">
        <div className="flex min-w-touch shrink-0 items-center">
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
        <div className="flex min-w-0 flex-1 justify-center">
          <h1 className="line-clamp-2 min-w-0 max-w-full break-words text-center text-heading leading-tight font-semibold text-ink-900">
            {title}
          </h1>
        </div>
        <div className="flex min-w-touch shrink-0 items-center justify-end">{right}</div>
      </div>
      {badge ? (
        <div className="-mt-1 flex w-full justify-center pb-1 leading-none">{badge}</div>
      ) : null}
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
