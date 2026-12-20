'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { AppBar, AppBarAction } from '@/components/AppBar'
import { Disclaimer } from '@/components/Disclaimer'
import { PlaceholderBadge } from '@/components/PlaceholderBadge'
import { StateBlock } from '@/components/cards'
import { disclaimerText } from '@/lib/guard/disclaimers'
import { isMinimalMode } from '@/lib/rules/night-window'
import {
  READINESS_STORAGE_KEY,
  emptyReadiness,
  groupReadiness,
  parseReadiness,
  readinessView,
  serializeReadiness,
  toggleReadinessGroup,
  type ReadinessGroupId,
  type ReadinessItemDef,
  type ReadinessState,
  type ReadinessView,
} from '@/lib/prep/readiness'

interface LoadState {
  items: ReadinessItemDef[]
  device: { model: string; firmware: string } | null
  latestNight: string | null
}

/** PG-09 睡前就绪清单（FR-PREP-10，Q9）：对外 3 条（3 组），组内 5 检查点只作条内提示。 */
export default function ReadinessPage() {
  const [data, setData] = useState<LoadState | null>(null)
  const [state, setState] = useState<ReadinessState>(emptyReadiness())
  const [view, setView] = useState<ReadinessView | null>(null)
  const [error, setError] = useState<string | null>(null)
  /** 夜间通道与首页/使用中同源门控：首屏按白天处理，挂载后按本机时间校正 */
  const [nightNow, setNightNow] = useState(false)

  useEffect(() => {
    setNightNow(isMinimalMode(new Date()))
  }, [])

  const load = useCallback(async () => {
    setError(null)
    try {
      const res = await fetch('/api/readiness')
      const d = await res.json()
      if (!res.ok) throw new Error('加载失败')
      setData(d as LoadState)
    } catch {
      setError('这次没加载出来，可以稍后再试，或直接去对话问一句。')
    }
  }, [])

  useEffect(() => {
    const saved = parseReadiness(typeof window !== 'undefined' ? localStorage.getItem(READINESS_STORAGE_KEY) : null)
    setState(saved)
    setView(readinessView(saved))
    void load()
  }, [load])

  function toggleGroup(id: ReadinessGroupId) {
    const now = new Date()
    const next = toggleReadinessGroup(state, id, now)
    setState(next)
    setView(readinessView(next, now))
    try {
      localStorage.setItem(READINESS_STORAGE_KEY, serializeReadiness(next))
    } catch {
      // 本地存储不可用时仍保留本次页面状态
    }
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-4 px-4 py-6">
      <AppBar
        title={
          <>
            睡前就绪清单
            <PlaceholderBadge />
          </>
        }
        backHref="/"
        backLabel="首页"
        right={
          /* 「卡点」是内部说法，这里直接用用户会遇到的情况命名 */
          <AppBarAction href="/prewear" label="戴着不舒服怎么办">
            不舒服
          </AppBarAction>
        }
      />

      {error ? (
        <>
          <StateBlock
            kind="degraded"
            text={error}
            action={{ label: '重试', onClick: () => void load() }}
            secondaryAction={{ label: '返回首页', href: '/' }}
          />
          <Link
            href="/handoff"
            className="inline-flex min-h-touch min-w-touch items-center justify-center self-start text-sm text-ink-700 underline transition-colors duration-[120ms] active:bg-surface-2"
          >
            转人工
          </Link>
        </>
      ) : null}
      {!data && !error ? (
        <div className="space-y-2" aria-busy="true">
          <div className="h-16 animate-pulse rounded-card bg-surface-2" />
          <div className="h-16 animate-pulse rounded-card bg-surface-2" />
        </div>
      ) : null}

      {data && data.items.length === 0 ? (
        <StateBlock kind="empty" text="今天没有需要确认的项，戴好面罩就行。" action="看佩戴卡点" />
      ) : null}

      {data && data.items.length > 0 && view ? (
        <>
          <section className="rounded-card border border-line bg-surface p-4">
            <div className="flex items-center justify-between">
              <p className="text-sm font-medium text-ink-900">{view.summary}</p>
              <span className="text-meta text-ink-600">
                完成 {view.rowDoneCount}/{view.rowTotal} 条
              </span>
            </div>
            <p className="mt-1 text-meta text-ink-600">
              {data.device ? `设备已连接 · ${data.device.model}` : '还没有绑定设备，今晚数据可能补不上'}
              {data.latestNight ? ` · 最近一夜 ${data.latestNight}` : ''}
            </p>
            <ul className="mt-3 space-y-3">
              {groupReadiness(view).map((group) => (
                <li key={group.id} className="rounded-card border border-line p-2">
                  <label className="flex min-h-touch items-start gap-2">
                    <input
                      type="checkbox"
                      checked={group.done}
                      onChange={() => toggleGroup(group.id)}
                      className="mt-1 h-5 w-5"
                    />
                    <span>
                      <span className="text-sm text-ink-900">{group.label}</span>
                      <span className="mt-1 block text-meta text-ink-600">{group.hint}</span>
                      {group.done ? (
                        <span className="mt-1 block text-meta text-good-700">已完成，24 小时内不再提醒</span>
                      ) : null}
                      <span className="mt-1 block text-meta text-ink-600">
                        {/* 5 个检查点降为条内提示，不单独占勾选项 */}
                        {group.items.map((item) => (item.suppressed ? `${item.label}（已完成）` : item.label)).join(' · ')}
                      </span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          </section>

          {view.allDone ? (
            <p className="rounded-card border border-good-700/40 bg-good-50 p-3 text-sm text-good-700">
              今天可以了。躺下前把面罩戴上就好。
            </p>
          ) : null}

          <div className="flex flex-wrap gap-2">
            <Link
              href="/prewear"
              className="inline-flex min-h-touch flex-1 items-center justify-center rounded-control border border-line-strong px-3 text-center text-sm transition-colors duration-[120ms] active:bg-surface-2"
            >
              戴上后不舒服
            </Link>
            <Link
              href="/using"
              className="inline-flex min-h-touch flex-1 items-center justify-center rounded-control border border-line-strong px-3 text-center text-sm transition-colors duration-[120ms] active:bg-surface-2"
            >
              使用中纠错
            </Link>
            {nightNow ? (
              <Link
                href="/night"
                className="inline-flex min-h-touch flex-1 items-center justify-center rounded-control border border-line-strong px-3 text-center text-sm transition-colors duration-[120ms] active:bg-surface-2"
              >
                夜间通道
              </Link>
            ) : null}
          </div>
        </>
      ) : null}

      <p className="text-meta text-ink-600">
        勾选只在你的手机上记录；已完成的项 24 小时内不再重复提醒。
      </p>
      <Disclaimer text={disclaimerText('SA-1')} />
    </main>
  )
}
