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

  // 打开时聚焦「我知道了」，Esc 关闭（CD-05：浮层必须可键盘关闭）
  useEffect(() => {
    if (!open) return
    restoreRef.current = document.activeElement
    closeRef.current?.focus()
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') close()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [open, close])

  if (!open) return null

  return (
    <div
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
            className="min-h-touch flex-1 rounded bg-brand-700 px-3 text-sm text-white"
          >
            我知道了
          </button>
          <Link
            href="/disclaimer"
            className="inline-flex min-h-touch flex-1 items-center justify-center rounded border border-line-strong px-3 text-sm text-ink-700"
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
