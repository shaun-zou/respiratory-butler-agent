'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { AppBar, AppBarAction } from '@/components/AppBar'
import { PlaceholderBadge } from '@/components/PlaceholderBadge'
import { StateBlock } from '@/components/cards'
import { UNAVAILABLE_STATUS, type CapabilityItem } from '@/lib/agent/capabilities'

/** PG-06 功能说明（FR-CHAT-03）：每项一句边界说明与当前状态。 */
export default function CapabilitiesPage() {
  const [items, setItems] = useState<CapabilityItem[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setError(null)
    const param = new URLSearchParams(window.location.search).get('cohort')
    const cohort = param === 'PB-1' || param === 'PB-2' || param === 'PB-3' ? param : 'unknown'
    try {
      const res = await fetch(`/api/capabilities?cohort=${cohort}`)
      const data = await res.json()
      if (!res.ok) throw new Error('加载失败')
      setItems(data.items as CapabilityItem[])
    } catch {
      setError('这次没加载出来，可以稍后再试，或先回对话问一句。')
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md min-w-0 flex-col gap-4 px-4 py-6">
      <AppBar
        title={
          <>
            我能做什么
            <PlaceholderBadge />
          </>
        }
        backHref="/chat"
        backLabel="对话"
        right={
          <AppBarAction href="/" label="首页">
            首页
          </AppBarAction>
        }
      />

      {error ? (
        <>
          <StateBlock
            kind="degraded"
            text={error}
            action={{ label: '重试', onClick: () => void load() }}
            secondaryAction={{ label: '返回对话', href: '/chat' }}
          />
          <Link
            href="/handoff"
            className="inline-flex min-h-touch min-w-touch items-center justify-center self-start text-sm text-ink-700 underline transition-colors duration-[120ms] active:bg-surface-2"
          >
            转人工
          </Link>
        </>
      ) : null}
      {!items && !error ? (
        <div className="space-y-2" aria-busy="true">
          <div className="h-20 animate-pulse rounded-card bg-surface-2" />
          <div className="h-20 animate-pulse rounded-card bg-surface-2" />
        </div>
      ) : null}

      {items && items.length === 0 ? (
        <StateBlock kind="empty" text="这里暂时没有可用的功能，直接去对话问一句也行。" />
      ) : null}

      {items && items.length > 0 ? (
        <>
          <ul className="space-y-2">
            {items.map((item) => (
              <li
                key={item.id}
                className={`rounded-card border p-3 ${
                  item.available ? 'border-line bg-surface' : 'border-line bg-canvas'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <p className={`break-words text-sm font-medium ${item.available ? 'text-ink-900' : 'text-ink-700'}`}>
                      {item.label}
                    </p>
                    <p className="mt-1 break-words text-meta text-ink-600">{item.boundary}</p>
                  </div>
                  {/* 状态文案较长（含夜数与日期），必须可换行，不能 shrink-0 顶出 320 视口 */}
                  <span
                    className={`min-w-0 max-w-full break-words rounded-full px-2 py-1 text-meta ${
                      item.available ? 'bg-good-50 text-good-700' : 'bg-surface-2 text-ink-600'
                    }`}
                  >
                    {item.status}
                  </span>
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Link
                    href={item.href}
                    className={`inline-flex min-h-touch items-center rounded-control px-3 text-sm transition-colors duration-[120ms] ${
                      item.available
                        ? 'bg-brand-700 text-white active:bg-brand-800'
                        : 'border border-line-strong text-ink-600 active:bg-surface-2'
                    }`}
                  >
                    {item.available
                      ? (item.actionLabel ?? '去对话')
                      : `${item.actionLabel ?? '去对话'}（${UNAVAILABLE_STATUS}）`}
                  </Link>
                  {item.available && item.pageHref ? (
                    <Link
                      href={item.pageHref}
                      className="inline-flex min-h-touch items-center rounded-control border border-line-strong px-3 text-sm text-ink-700 transition-colors duration-[120ms] active:bg-surface-2"
                    >
                      直接打开
                    </Link>
                  ) : null}
                </div>
                {item.note ? <p className="mt-2 text-meta text-watch-700">{item.note}</p> : null}
              </li>
            ))}
          </ul>
          <p className="text-meta text-ink-600">
            这些功能都可以在对话里直接用；除了直接在输入框提问，快捷提问也会进入同一套对话。
          </p>
          <p className="text-meta text-ink-600">
            点开后会直接进入对话，不跳转到单独页面；暂未开放的功能会标注「暂未开放」。
          </p>
        </>
      ) : null}
    </main>
  )
}
