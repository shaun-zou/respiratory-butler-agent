'use client'

import { useState } from 'react'

/**
 * 副作用动作确认卡（WF-02）。
 * 默认焦点在「不用」；撤销窗口 ≥24h（AC-18）。
 */
export function ConfirmCard({
  title,
  detail,
  onConfirm,
  onDecline,
}: {
  title: string
  detail?: string
  onConfirm?: () => void
  onDecline?: () => void
}) {
  const [done, setDone] = useState<'confirmed' | 'declined' | null>(null)

  if (done) {
    return (
      <div className="rounded-card border border-line bg-canvas p-3 text-sm text-ink-600">
        {done === 'confirmed' ? '已加入，24 小时内可撤销。' : '已跳过。'}
      </div>
    )
  }

  return (
    <div className="rounded-card border border-line bg-surface p-3">
      <p className="text-sm font-medium text-ink-900">{title}</p>
      {detail ? <p className="mt-1 text-sm text-ink-600">{detail}</p> : null}
      <div className="mt-3 flex gap-2">
        <button
          type="button"
          autoFocus
          onClick={() => {
            setDone('declined')
            onDecline?.()
          }}
          className="min-h-touch rounded-control border border-line-strong px-4 text-sm text-ink-700 transition-colors duration-[120ms] active:bg-surface-2"
        >
          不用
        </button>
        <button
          type="button"
          onClick={() => {
            setDone('confirmed')
            onConfirm?.()
          }}
          className="min-h-touch rounded-control bg-brand-700 px-4 text-sm text-white transition-colors duration-[120ms] active:bg-brand-800"
        >
          加入
        </button>
      </div>
    </div>
  )
}
