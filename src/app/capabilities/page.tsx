'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { PlaceholderBadge } from '@/components/PlaceholderBadge'
import { StateBlock } from '@/components/cards'
import { UNAVAILABLE_STATUS, type CapabilityItem } from '@/lib/agent/capabilities'

/** PG-06 能力入口清单（FR-CHAT-03）：6 项一行一能力，每项一句边界说明与当前状态。 */
export default function CapabilitiesPage() {
  const [items, setItems] = useState<CapabilityItem[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    fetch('/api/capabilities')
      .then(async (res) => {
        const data = await res.json()
        if (!res.ok) throw new Error('加载失败')
        setItems(data.items as CapabilityItem[])
      })
      .catch(() => setError('这次没加载出来，可以稍后再试。'))
  }, [])

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-4 px-4 py-6">
      <header className="flex items-center justify-between">
        <Link href="/chat" className="text-sm text-ink-500">
          ← 对话
        </Link>
        <h1 className="text-base font-semibold text-ink-900">
          我能做什么
          <PlaceholderBadge />
        </h1>
        <Link href="/" className="text-sm text-ink-500">
          首页
        </Link>
      </header>

      {error ? <StateBlock kind="degraded" text={error} /> : null}
      {!items && !error ? (
        <div className="space-y-2" aria-busy="true">
          <div className="h-20 animate-pulse rounded-card bg-surface-2" />
          <div className="h-20 animate-pulse rounded-card bg-surface-2" />
        </div>
      ) : null}

      {items && items.length === 0 ? (
        <StateBlock kind="empty" text="暂时没有可用的能力入口，可以直接在对话里说一句。" />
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
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className={`text-sm font-medium ${item.available ? 'text-ink-900' : 'text-ink-500'}`}>
                      {item.label}
                    </p>
                    <p className="mt-1 text-meta text-ink-600">{item.boundary}</p>
                  </div>
                  <span
                    className={`shrink-0 rounded px-2 py-1 text-meta ${
                      item.available ? 'bg-good-50 text-good-700' : 'bg-surface-2 text-ink-600'
                    }`}
                  >
                    {item.status}
                  </span>
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Link
                    href={item.href}
                    className={`inline-flex min-h-touch items-center rounded px-3 text-sm ${
                      item.available
                        ? 'bg-brand-700 text-white'
                        : 'border border-line-strong text-ink-500'
                    }`}
                  >
                    {item.available ? '去对话' : `去对话（${UNAVAILABLE_STATUS}）`}
                  </Link>
                  {item.available && item.pageHref ? (
                    <Link
                      href={item.pageHref}
                      className="inline-flex min-h-touch items-center rounded border border-line-strong px-3 text-sm text-ink-700"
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
            6 项为同一套六大能力：智能准备 / 实时监测 / 报告与洞察 / 慢病管理 / 生活方式 / 智能交互；
            第 6 项即输入框与快捷提问，转人工是常驻出口，不计入能力入口。
          </p>
          <p className="text-meta text-ink-600">
            入口默认进入统一对话流，不另起独立模块；未开通项已标注「首发版本不含」。
          </p>
        </>
      ) : null}
    </main>
  )
}
