'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { SummaryCard, StateBlock, Section } from '@/components/cards'
import { disclaimerText } from '@/lib/guard/disclaimers'
import { Disclaimer } from '@/components/Disclaimer'
import { PlaceholderBadge } from '@/components/PlaceholderBadge'

interface MorningReport {
  nightDate: string
  usage: string
  ahi: number | null
  leakP95: number | null
  quality: string
  grade: string | null
  gradeLabel: string | null
  reasons: Array<{ code: string; field: string; detail: string }>
  sampleNights: number
  window: string
  lastUpdate: string
  ruleVersion: string
  isPlaceholder: boolean
}

const CAPABILITIES = [
  { href: '/chat', label: '智能准备' },
  { href: '/chat', label: '实时监测' },
  { href: '/chat', label: '报告' },
  { href: '/chat', label: '慢病管理' },
  { href: '/chat', label: '生活方式' },
]

export default function HomePage() {
  const [report, setReport] = useState<MorningReport | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    fetch('/api/reports/morning')
      .then((r) => r.json())
      .then((d) => {
        if (d.empty) setError('昨夜未使用')
        else setReport(d)
      })
      .catch(() => setError('无法加载'))
  }, [])

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col gap-4 px-4 py-6">
      <header className="flex items-center justify-between">
        <h1 className="text-xl font-semibold text-slate-900">
          早上好，阿宁
          <PlaceholderBadge />
        </h1>
        <Link href="/handoff" className="text-sm text-slate-500">
          转人工
        </Link>
      </header>

      {error ? (
        <StateBlock kind="empty" text={error} action="去配对" />
      ) : report ? (
        <SummaryCard
          title={`昨夜 · ${report.nightDate}`}
          isPlaceholder={report.isPlaceholder}
          metrics={[
            { label: '使用', value: report.usage },
            { label: 'AHI', value: report.ahi !== null ? String(report.ahi) : '—' },
            { label: '漏气', value: report.leakP95 !== null ? `${report.leakP95}` : '—' },
          ]}
          conclusion={
            report.grade
              ? `${report.gradeLabel}${report.reasons.length > 0 ? '：' + report.reasons[0]!.detail : ''}`
              : '昨夜数据不完整，不出结论。'
          }
          primaryAction="看详情"
          sampleNote={`基于 ${report.sampleNights} 晚`}
        />
      ) : (
        <StateBlock kind="degraded" text="加载中…" />
      )}

      <Section title="今夜待办">
        <ul className="space-y-1">
          <li>✓ 睡前就绪清单</li>
          <li>○ 侧卧提醒</li>
        </ul>
      </Section>

      <Section title="快捷提问">
        <div className="flex flex-wrap gap-2">
          <Link href="/chat?q=昨晚漏气为什么高" className="rounded border border-slate-300 px-2 py-1 text-sm">
            昨晚漏气为什么高
          </Link>
          <Link href="/chat?q=AHI 4.1 算好吗" className="rounded border border-slate-300 px-2 py-1 text-sm">
            AHI 4.1 算好吗
          </Link>
        </div>
      </Section>

      <Section title="能力入口">
        <div className="grid grid-cols-3 gap-2">
          {CAPABILITIES.map((c) => (
            <Link
              key={c.label}
              href={c.href}
              className="min-h-[44px] rounded border border-slate-300 px-2 py-2 text-center text-sm"
            >
              {c.label}
            </Link>
          ))}
        </div>
        <p className="mt-1 text-[12px] text-slate-400">第 6 项入口即下方输入框。</p>
      </Section>

      <Disclaimer text={disclaimerText('SA-1')} />

      <Link
        href="/chat"
        className="sticky bottom-4 mt-2 min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-600"
      >
        问点什么…
      </Link>
    </main>
  )
}
