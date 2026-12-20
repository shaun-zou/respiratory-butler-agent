'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { AppBar, AppBarAction } from '@/components/AppBar'
import { PlaceholderBadge } from '@/components/PlaceholderBadge'
import { StateBlock } from '@/components/cards'
import { fetchJson, isSlowLoad } from '@/lib/ui/fetch'
import type { MessageCenterView } from '@/lib/monitor/message-center'

/** PG-27 消息中心（FR-MON-07/08/09；AC-11）：提醒历史与当日打扰预算余量。 */
export default function MessagesPage() {
  const [data, setData] = useState<(MessageCenterView & { settingsHref: string }) | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setError(null)
    try {
      const d = await fetchJson<MessageCenterView & { settingsHref: string }>('/api/messages')
      setData(d)
    } catch (e) {
      setError(isSlowLoad(e) ? '网络有点慢，已停止等待。可以重试，或先看晨间摘要。' : '这次没加载出来，可以稍后再试。')
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-4 px-4 py-6">
      <AppBar
        title={
          <>
            消息中心
            <PlaceholderBadge />
          </>
        }
        backHref="/"
        backLabel="首页"
        right={
          <AppBarAction href="/settings/profile" label="设置">
            设置
          </AppBarAction>
        }
      />

      {error ? (
        <StateBlock
          kind="degraded"
          text={error}
          action={{ label: '重试', onClick: () => void load() }}
          secondaryAction={{ label: '看晨间摘要', href: '/reports/morning' }}
        />
      ) : null}
      {!data && !error ? (
        <div className="space-y-2" aria-busy="true">
          <div className="h-16 animate-pulse rounded-card bg-surface-2" />
          <div className="h-16 animate-pulse rounded-card bg-surface-2" />
        </div>
      ) : null}

      {data ? (
        <>
          <section className="rounded-card border border-line bg-surface p-4">
            <div className="flex items-center justify-between">
              <h2 className="text-heading text-ink-900">今日提醒额度</h2>
              <span className="text-sm text-ink-900">
                还可提醒 {data.budget.remaining} 次（共 {data.budget.limit} 次）
              </span>
            </div>
            {/* 预算刻度：段数取当日上限（PRD 非安全类每日 ≤2），实心=已用、空=剩余，不只靠颜色 */}
            <div
              className="mt-2 flex items-center gap-1"
              role="img"
              aria-label={`今日提醒已用 ${data.budget.used} 次，剩余 ${data.budget.remaining} 次，共 ${data.budget.limit} 次`}
            >
              {Array.from({ length: data.budget.limit }).map((_, index) => (
                <span
                  key={index}
                  aria-hidden="true"
                  className={`h-2 flex-1 rounded-full ${
                    index < data.budget.used ? 'bg-brand-700' : 'border border-line-strong bg-surface-2'
                  }`}
                />
              ))}
            </div>
            <p className="mt-1 text-meta text-ink-600">
              已用 {data.budget.used} 次 · 剩余 {data.budget.remaining} 次；安全类提醒不占普通提醒额度。
            </p>
            <p className={`mt-2 rounded-card p-2 text-meta ${data.silent.active ? 'bg-surface-2 text-ink-700' : 'bg-canvas text-ink-600'}`}>
              {data.silent.label}（当前{data.silent.active ? '处于' : '不在'}免打扰时段）
            </p>
            <Link href={data.settingsHref} className="mt-2 inline-flex min-h-touch items-center rounded-control border border-line-strong px-3 text-sm transition-colors duration-[120ms] active:bg-surface-2">
              调整提醒策略与免打扰
            </Link>
          </section>

          {data.empty ? (
            <StateBlock
              kind="empty"
              text="今天还没有推送过提醒；安全类提醒会在这里留记录。"
              action={{ label: '调整提醒策略', href: data.settingsHref }}
              secondaryAction={{ label: '看晨间摘要', href: '/reports/morning' }}
            />
          ) : (
            <ul className="space-y-2">
              {data.items.map((item) => (
                <li key={item.id} className="rounded-card border border-line bg-surface p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm text-ink-900">{item.title}</p>
                      <p className="mt-1 text-meta text-ink-600">
                        {item.at ? new Date(item.at).toLocaleString('zh-CN', { hour12: false }) : '未送达'}
                        {item.nightDate ? ` · ${item.nightDate}` : ''}
                      </p>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2 py-1 text-meta ${
                        item.status === 'delivered' ? 'bg-good-50 text-good-700' : 'bg-surface-2 text-ink-600'
                      }`}
                    >
                      {item.status === 'delivered' ? '已送达' : '未送达'}
                    </span>
                  </div>
                  <p className="mt-1 text-meta text-ink-600">{item.statusText}</p>
                  <Link
                    href={item.href}
                    className="mt-2 inline-flex min-h-touch items-center rounded-control border border-line-strong px-3 text-sm text-ink-700 transition-colors duration-[120ms] active:bg-surface-2"
                  >
                    看相关页面
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </>
      ) : null}

      <p className="text-meta text-ink-600">
        提醒历史只读；如需减少打扰，可在设置里调整频率或免打扰时段。
      </p>
    </main>
  )
}
