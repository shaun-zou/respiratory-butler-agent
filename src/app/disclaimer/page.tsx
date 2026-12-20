'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Disclaimer } from '@/components/Disclaimer'
import { PlaceholderBadge } from '@/components/PlaceholderBadge'
import { disclaimerText } from '@/lib/guard/disclaimers'
import { CALIBER_NOTE } from '@/lib/scenarios/aa4-morning'
import {
  OVERLAY_DAILY_MAX,
  OVERLAY_STORAGE_KEY,
  OVERLAY_WEEKLY_MAX,
  overlayCounts,
  parseOverlay,
} from '@/lib/guard/overlay'

/**
 * PG-19 免责声明浮层的完整说明页（FR-CHAT-08）。
 * 浮层展示次数与 SA-1 常驻文本声明独立计数，这里只读同一份本地记录。
 */
export default function DisclaimerPage() {
  const [counts, setCounts] = useState<{ today: number; week: number } | null>(null)

  useEffect(() => {
    const stamps = parseOverlay(typeof window !== 'undefined' ? localStorage.getItem(OVERLAY_STORAGE_KEY) : null)
    setCounts(overlayCounts(stamps, new Date()))
  }, [])

  const items = [
    { id: 'SA-1', title: '我是谁、不做什么', text: disclaimerText('SA-1') },
    { id: 'SA-2', title: '数据说明', text: CALIBER_NOTE },
    { id: 'SA-3', title: '建议的性质', text: disclaimerText('SA-3') },
    { id: 'SA-4', title: '医疗判断边界', text: disclaimerText('SA-4') },
    {
      id: 'SA-5',
      title: '转人工说明',
      text: '转人工时会展示预计等待与留言通道；非服务时段只留留言与预约回电，不静默挂起。',
    },
    { id: 'SA-6', title: '紧急情况', text: disclaimerText('SA-6') },
  ]

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-4 px-4 py-6">
      <header className="flex items-center justify-between">
        <Link href="/chat" className="inline-flex min-h-touch min-w-touch items-center justify-center text-sm text-ink-600 transition-colors duration-[120ms] active:bg-surface-2">
          ← 对话
        </Link>
        <h1 className="text-base font-semibold text-ink-900">
          免责与能力边界
          <PlaceholderBadge />
        </h1>
        <Link href="/capabilities" className="inline-flex min-h-touch min-w-touch items-center justify-center text-sm text-ink-600 transition-colors duration-[120ms] active:bg-surface-2">
         功能说明
        </Link>
      </header>

      <Disclaimer text={disclaimerText('SA-1')} />

      <section className="rounded-card border border-line bg-surface p-4">
        <h2 className="text-heading text-ink-900">浮层展示次数</h2>
        <p className="mt-1 text-meta text-ink-600">
          {counts
            ? `今天已展示 ${counts.today}/${OVERLAY_DAILY_MAX} 次 · 近 7 天 ${counts.week}/${OVERLAY_WEEKLY_MAX} 次（每天最多 ${OVERLAY_DAILY_MAX} 次，每 7 天最多 ${OVERLAY_WEEKLY_MAX} 次）`
            : '读取中…'}
        </p>
        <p className="mt-1 text-meta text-ink-600">
          浮层只在首次进入对话时展示一次，与页面常驻的 SA-1 小字独立计数；关闭后当天不再弹出。
        </p>
      </section>

      <ul className="space-y-2">
        {items.map((item) => (
          <li key={item.id} className="rounded-card border border-line bg-surface p-3">
            <p className="text-meta text-ink-600">
              {item.id} · {item.title}
            </p>
            <p className="mt-1 text-sm text-ink-900">{item.text}</p>
          </li>
        ))}
      </ul>

      <p className="text-meta text-ink-600">
        涉及药物、剂量、治疗参数与检查解读的问题，回复末尾会附边界句；不会调整你的设备参数。
      </p>
      <Link
        href="/chat"
        className="inline-flex min-h-touch items-center justify-center rounded-control bg-brand-700 px-4 text-center text-sm text-white transition-colors duration-[120ms] active:bg-brand-800"
      >
        我知道了，回对话
      </Link>
    </main>
  )
}
