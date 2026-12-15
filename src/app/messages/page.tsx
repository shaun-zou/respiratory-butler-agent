'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { PlaceholderBadge } from '@/components/PlaceholderBadge'
import { StateBlock } from '@/components/cards'
import type { MessageCenterView } from '@/lib/monitor/message-center'

/** PG-27 消息中心（FR-MON-07/08/09；AC-11）：提醒历史与当日打扰预算余量。 */
export default function MessagesPage() {
  const [data, setData] = useState<(MessageCenterView & { settingsHref: string }) | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    fetch('/api/messages')
      .then(async (res) => {
        const d = await res.json()
        if (!res.ok) throw new Error('加载失败')
        setData(d as MessageCenterView & { settingsHref: string })
      })
      .catch(() => setError('这次没加载出来，可以稍后再试。'))
  }, [])

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col gap-4 px-4 py-6">
      <header className="flex items-center justify-between">
        <Link href="/" className="text-sm text-slate-500">
          ← 首页
        </Link>
        <h1 className="text-base font-semibold text-slate-900">
          消息中心
          <PlaceholderBadge />
        </h1>
        <Link href="/settings/profile" className="text-sm text-slate-500">
          设置
        </Link>
      </header>

      {error ? <StateBlock kind="degraded" text={error} /> : null}
      {!data && !error ? (
        <div className="space-y-2" aria-busy="true">
          <div className="h-16 animate-pulse rounded-xl bg-slate-100" />
          <div className="h-16 animate-pulse rounded-xl bg-slate-100" />
        </div>
      ) : null}

      {data ? (
        <>
          <section className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-medium text-slate-500">今日打扰预算</h2>
              <span className="text-sm text-slate-900">
                剩余 {data.budget.remaining}/{data.budget.limit}
              </span>
            </div>
            <p className="mt-1 text-[12px] text-slate-500">
              已用 {data.budget.used} 条；安全类提醒不占非安全类预算。
            </p>
            <p className={`mt-2 rounded p-2 text-[12px] ${data.silent.active ? 'bg-slate-100 text-slate-700' : 'bg-slate-50 text-slate-500'}`}>
              {data.silent.label}（当前{data.silent.active ? '处于' : '不在'}静默时段）
            </p>
            <Link href={data.settingsHref} className="mt-2 inline-flex min-h-[44px] items-center rounded border border-slate-300 px-3 text-sm">
              调整提醒策略与免打扰
            </Link>
          </section>

          {data.empty ? (
            <StateBlock kind="empty" text="今天还没有推送过提醒；安全类提醒会在这里留记录。" />
          ) : (
            <ul className="space-y-2">
              {data.items.map((item) => (
                <li key={item.id} className="rounded-xl border border-slate-200 bg-white p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-sm text-slate-900">{item.title}</p>
                      <p className="mt-1 text-[12px] text-slate-500">
                        {item.at ? new Date(item.at).toLocaleString('zh-CN', { hour12: false }) : '未触达'}
                        {item.nightDate ? ` · ${item.nightDate}` : ''}
                      </p>
                    </div>
                    <span
                      className={`shrink-0 rounded px-2 py-1 text-[12px] ${
                        item.status === 'delivered'
                          ? 'bg-emerald-50 text-emerald-800'
                          : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {item.status === 'delivered' ? '已触达' : '未触达'}
                    </span>
                  </div>
                  <p className="mt-1 text-[12px] text-slate-600">{item.statusText}</p>
                </li>
              ))}
            </ul>
          )}
        </>
      ) : null}

      <p className="text-[12px] text-slate-400">
        提醒历史只读；如需减少打扰，可在设置里调整频率或免打扰时段。
      </p>
    </main>
  )
}
