'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Disclaimer } from '@/components/Disclaimer'
import { PlaceholderBadge } from '@/components/PlaceholderBadge'
import { StateBlock } from '@/components/cards'
import { disclaimerText } from '@/lib/guard/disclaimers'
import {
  READINESS_STORAGE_KEY,
  emptyReadiness,
  parseReadiness,
  readinessView,
  serializeReadiness,
  toggleReadiness,
  type ReadinessItemDef,
  type ReadinessState,
  type ReadinessView,
} from '@/lib/prep/readiness'

interface LoadState {
  items: ReadinessItemDef[]
  device: { model: string; firmware: string } | null
  latestNight: string | null
}

/** PG-09 睡前就绪清单（FR-PREP-10）：5 项勾选，已完成项 24 小时内不重复提醒。 */
export default function ReadinessPage() {
  const [data, setData] = useState<LoadState | null>(null)
  const [state, setState] = useState<ReadinessState>(emptyReadiness())
  const [view, setView] = useState<ReadinessView | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const saved = parseReadiness(typeof window !== 'undefined' ? localStorage.getItem(READINESS_STORAGE_KEY) : null)
    setState(saved)
    setView(readinessView(saved))
    fetch('/api/readiness')
      .then(async (res) => {
        const d = await res.json()
        if (!res.ok) throw new Error('加载失败')
        setData(d as LoadState)
        setView(readinessView(saved))
      })
      .catch(() => setError('这次没加载出来，可以稍后再试。'))
  }, [])

  function toggle(id: ReadinessItemDef['id']) {
    const now = new Date()
    const next = toggleReadiness(state, id, now)
    setState(next)
    setView(readinessView(next, now))
    try {
      localStorage.setItem(READINESS_STORAGE_KEY, serializeReadiness(next))
    } catch {
      // 本地存储不可用时仍保留本次页面状态
    }
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col gap-4 px-4 py-6">
      <header className="flex items-center justify-between">
        <Link href="/" className="text-sm text-slate-500">
          ← 首页
        </Link>
        <h1 className="text-base font-semibold text-slate-900">
          睡前就绪清单
          <PlaceholderBadge />
        </h1>
        <Link href="/prewear" className="text-sm text-slate-500">
          卡点
        </Link>
      </header>

      {error ? <StateBlock kind="degraded" text={error} /> : null}
      {!data && !error ? (
        <div className="space-y-2" aria-busy="true">
          <div className="h-16 animate-pulse rounded-xl bg-slate-100" />
          <div className="h-16 animate-pulse rounded-xl bg-slate-100" />
        </div>
      ) : null}

      {data && data.items.length === 0 ? (
        <StateBlock kind="empty" text="今天没有需要确认的项，戴好面罩就行。" action="看佩戴卡点" />
      ) : null}

      {data && data.items.length > 0 && view ? (
        <>
          <section className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex items-center justify-between">
              <p className="text-sm font-medium text-slate-900">{view.summary}</p>
              <span className="text-[12px] text-slate-400">
                {view.doneCount}/{view.items.length}
              </span>
            </div>
            <p className="mt-1 text-[12px] text-slate-500">
              {data.device ? `设备已连接 · ${data.device.model}` : '还没有绑定设备，今晚数据可能补不上'}
              {data.latestNight ? ` · 最近一夜 ${data.latestNight}` : ''}
            </p>
            <ul className="mt-3 space-y-2">
              {view.items.map((item) => (
                <li key={item.id}>
                  <label className="flex min-h-[44px] items-start gap-2 rounded border border-slate-200 p-2">
                    <input
                      type="checkbox"
                      checked={item.done}
                      onChange={() => toggle(item.id)}
                      className="mt-1 h-5 w-5"
                    />
                    <span>
                      <span className="text-sm text-slate-900">{item.label}</span>
                      <span className="ml-2 text-[12px] text-slate-500">{item.hint}</span>
                      {item.suppressed ? (
                        <span className="block text-[12px] text-emerald-700">
                          已完成，24 小时内不再提醒
                        </span>
                      ) : null}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          </section>

          {view.allDone ? (
            <p className="rounded border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
              今天可以了。躺下前把面罩戴上就好。
            </p>
          ) : null}

          <div className="flex gap-2">
            <Link
              href="/prewear"
              className="min-h-[44px] flex-1 rounded border border-slate-300 px-3 text-center text-sm leading-[44px]"
            >
              戴上后不舒服
            </Link>
            <Link
              href="/night"
              className="min-h-[44px] flex-1 rounded border border-slate-300 px-3 text-center text-sm leading-[44px]"
            >
              夜间通道
            </Link>
          </div>
        </>
      ) : null}

      <p className="text-[12px] text-slate-400">
        勾选只在你的手机上记录；已完成的项 24 小时内不再重复提醒。
      </p>
      <Disclaimer text={disclaimerText('SA-1')} />
    </main>
  )
}
