'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { disclaimerText } from '@/lib/guard/disclaimers'
import {
  OVERLAY_STORAGE_KEY,
  parseOverlay,
  recordOverlay,
  serializeOverlay,
  shouldShowOverlay,
} from '@/lib/guard/overlay'

/**
 * PG-19 免责声明浮层（FR-CHAT-08）。
 *
 * 首次进入对话时展示一次，需「我知道了」关闭；每日 ≤1 次、每 7 天 ≤2 次，
 * 与 SA-1 常驻文本声明独立计数。展示即计数，关闭后当天不再弹出。
 */
export function DisclaimerOverlay() {
  const [open, setOpen] = useState(false)
  const closeRef = useRef<HTMLButtonElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const restoreRef = useRef<Element | null>(null)

  const close = useCallback(() => {
    setOpen(false)
    // 关闭后焦点回到触发元素（§7.3 浮层规则）
    if (restoreRef.current instanceof HTMLElement) restoreRef.current.focus()
  }, [])

  useEffect(() => {
    let stamps: string[] = []
    try {
      stamps = parseOverlay(localStorage.getItem(OVERLAY_STORAGE_KEY))
    } catch {
      stamps = []
    }
    const now = new Date()
    const decision = shouldShowOverlay(stamps, now)
    if (!decision.show) return
    try {
      localStorage.setItem(OVERLAY_STORAGE_KEY, serializeOverlay(recordOverlay(stamps, now)))
    } catch {
      // 本地存储不可用时仍展示本次浮层，只是无法计数
    }
    setOpen(true)
  }, [])

  // 打开时聚焦「我知道了」，Esc 关闭（CD-05：浮层必须可键盘关闭）；Tab 焦点留在浮层内
  useEffect(() => {
    if (!open) return
    restoreRef.current = document.activeElement
    closeRef.current?.focus()
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        close()
        return
      }
      if (event.key !== 'Tab') return
      // 焦点陷阱：背景页面在浮层期间不可达（aria-modal 的可键盘兑现）
      const root = dialogRef.current
      if (!root) return
      const nodes = Array.from(
        root.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])'),
      ).filter((el) => !el.hasAttribute('disabled'))
      if (nodes.length === 0) {
        event.preventDefault()
        return
      }
      const first = nodes[0] as HTMLElement
      const last = nodes[nodes.length - 1] as HTMLElement
      const active = document.activeElement
      if (event.shiftKey) {
        if (active === first || !root.contains(active)) {
          event.preventDefault()
          last.focus()
        }
      } else if (active === last || !root.contains(active)) {
        event.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [open, close])

  if (!open) return null

  return (
    <div
      ref={dialogRef}
      className="fixed inset-0 z-50 flex items-end bg-ink-900/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="disclaimer-overlay-title"
      onClick={(event) => {
        if (event.target === event.currentTarget) close()
      }}
    >
      <section className="w-full rounded-card bg-surface p-4">
        <h2 id="disclaimer-overlay-title" className="text-base font-semibold text-ink-900">
          先说清楚边界
        </h2>
        <p className="mt-2 text-sm text-ink-700">{disclaimerText('SA-1')}</p>
        <ul className="mt-2 space-y-1 text-meta text-ink-600">
          <li>· 数据来自你的设备记录，可能与医院睡眠监测口径不同</li>
          <li>· 涉及药物、剂量、治疗参数与检查解读，我只解释不判断</li>
          <li>· 紧急情况请立即联系 120 或就近急诊</li>
        </ul>
        <div className="mt-3 flex gap-2">
          <button
            ref={closeRef}
            type="button"
            onClick={close}
            className="min-h-touch flex-1 rounded-control bg-brand-700 px-3 text-sm text-white transition-colors duration-[120ms] active:bg-brand-800"
          >
            我知道了
          </button>
          <Link
            href="/disclaimer"
            className="inline-flex min-h-touch flex-1 items-center justify-center rounded-control border border-line-strong px-3 text-sm text-ink-700 transition-colors duration-[120ms] active:bg-surface-2"
          >
            完整说明
          </Link>
        </div>
        <p className="mt-2 text-meta text-ink-600">
          这个浮层每天最多 1 次、每 7 天最多 2 次，与页面常驻的声明小字分开计数。
        </p>
      </section>
    </div>
  )
}
