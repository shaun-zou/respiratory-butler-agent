import Link from 'next/link'
import { SampleNote } from '@/components/SampleNote'

/**
 * 状态占位块（UI-1/UI-2，设计规范 §6.3/§7.3）。
 *
 * 覆盖五态：加载 / 空 / 部分数据 / 降级（含错误）/ 未开通，外加夜间态。
 * 每种状态都必须给出口；降级与错误不用红色，用 watch 浅底；夜间用夜间底。
 */
export type StateBlockKind =
  | 'loading'
  | 'empty'
  | 'partial'
  | 'degraded'
  | 'error'
  | 'unavailable'
  | 'night'

export interface StateAction {
  label: string
  href?: string
  onClick?: () => void
}

export interface StateBlockProps {
  kind: StateBlockKind
  title?: string
  text?: string
  /** 兼容旧调用（string + onAction）；新代码建议传 StateAction */
  action?: string | StateAction
  onAction?: () => void
  secondaryAction?: StateAction
  /** 部分数据态展示的样本晚数 */
  sampleNights?: number
}

const DEFAULT_TEXT: Record<StateBlockKind, string> = {
  loading: '正在读取数据…',
  empty: '还没有可用的数据。',
  partial: '基于现有数据，先给结论。',
  degraded: '这次没生成好，请重新描述。',
  error: '这次没加载出来，可以稍后再试。',
  unavailable: '这个功能暂未开放。',
  night: '现在是夜间简短模式，明早再看报告。',
}

const TONE: Record<StateBlockKind, string> = {
  loading: 'border-line bg-surface text-ink-600',
  empty: 'border-line bg-surface text-ink-700',
  partial: 'border-line bg-canvas text-ink-700',
  degraded: 'border-watch-700/40 bg-watch-50 text-watch-700',
  error: 'border-watch-700/40 bg-watch-50 text-watch-700',
  unavailable: 'border-line bg-canvas text-ink-600',
  night: 'border-night-line bg-night-surface text-night-text',
}

function toAction(action: string | StateAction | undefined, onAction?: () => void): StateAction | null {
  if (!action) return null
  if (typeof action === 'string') return { label: action, onClick: onAction }
  return action
}

function ActionButton({ action, tone }: { action: StateAction; tone: 'primary' | 'secondary' }) {
  const cls =
    tone === 'primary'
      ? 'inline-flex min-h-touch items-center rounded-control bg-brand-700 px-4 text-body-sm font-medium text-white transition-colors duration-[120ms] active:bg-brand-800'
      : 'inline-flex min-h-touch items-center rounded-control border border-line-strong px-4 text-body-sm text-ink-700 transition-colors duration-[120ms] active:bg-surface-2'
  if (action.href) {
    return (
      <Link href={action.href} className={cls}>
        {action.label}
      </Link>
    )
  }
  return (
    <button type="button" onClick={action.onClick} className={cls}>
      {action.label}
    </button>
  )
}

export function StateBlock({
  kind,
  title,
  text,
  action,
  onAction,
  secondaryAction,
  sampleNights,
}: StateBlockProps) {
  const primary = toAction(action, onAction)
  const body = text ?? DEFAULT_TEXT[kind]
  const isNight = kind === 'night'
  const live = kind === 'loading' || kind === 'degraded' || kind === 'error'

  return (
    <div
      role="status"
      aria-live={live ? 'polite' : undefined}
      aria-busy={kind === 'loading' ? true : undefined}
      className={`rounded-card border p-3 text-body-sm ${TONE[kind]}`}
    >
      {title ? <p className="text-heading font-semibold">{title}</p> : null}
      <p className={isNight ? 'text-night' : undefined}>{body}</p>
      {kind === 'partial' && sampleNights !== undefined ? (
        <p className="mt-1">
          <SampleNote nights={sampleNights} />
        </p>
      ) : null}
      {primary || secondaryAction ? (
        <div className="mt-2 flex flex-wrap gap-2">
          {primary ? <ActionButton action={primary} tone="primary" /> : null}
          {secondaryAction ? <ActionButton action={secondaryAction} tone="secondary" /> : null}
        </div>
      ) : null}
    </div>
  )
}
