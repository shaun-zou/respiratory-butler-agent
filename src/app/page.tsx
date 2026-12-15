'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { SummaryCard, StateBlock, Section } from '@/components/cards'
import { disclaimerText } from '@/lib/guard/disclaimers'
import { missingMetricText, type MorningBranch } from '@/lib/scenarios/aa4-morning'
import { Disclaimer } from '@/components/Disclaimer'
import { PlaceholderBadge } from '@/components/PlaceholderBadge'
import type { ConclusionGrade } from '@/lib/types'

interface MorningReport {
  nightDate: string
  usage: string | null
  ahi: string | null
  leakP95: string | null
  quality: string | null
  grade: ConclusionGrade | null
  gradeLabel: string | null
  reasons: Array<{ code: string; field: string; detail: string }>
  sampleNights: number
  window: string
  lastUpdate: string | null
  ruleVersion: string
  branch: MorningBranch
  conclusion: string | null
  advice: string
  lines: string[]
  isPlaceholder: boolean
}

const CAPABILITIES = [
  { href: '/prewear', label: '智能准备' },
  { href: '/night', label: '实时监测' },
  { href: '/reports', label: '报告' },
  { href: '/reports/visit-pack', label: '慢病管理' },
  { href: '/chat', label: '生活方式' },
]

interface ChurnState {
  signal: string | null
  detail: string | null
  suppressed: boolean
  care: { text: string; options: string[] } | null
  ticket: { id: string } | null
}

export default function HomePage() {
  const [report, setReport] = useState<MorningReport | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [churn, setChurn] = useState<ChurnState | null>(null)
  const router = useRouter()

  async function loadMorning() {
    setError(null)
    try {
      const r = await fetch('/api/reports/morning')
      const d = await r.json()
      if (d.empty) setError('昨夜未使用')
      else setReport(d)
    } catch {
      setError('无法加载')
    }
  }

  useEffect(() => {
    void loadMorning()
    fetch('/api/churn/scan')
      .then((r) => r.json())
      .then((d: ChurnState) => setChurn(d))
      .catch(() => setChurn(null))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col gap-4 px-4 py-6">
      <header className="flex items-center justify-between">
        <h1 className="text-xl font-semibold text-ink-900">
          早上好，阿宁
          <PlaceholderBadge />
        </h1>
        <Link href="/handoff" className="text-sm text-ink-500">
          转人工
        </Link>
      </header>

      <div className="flex justify-end gap-3 text-meta text-ink-600">
        <Link href="/messages">消息中心</Link>
        <Link href="/settings/profile">设置</Link>
        <Link href="/capabilities">能力清单</Link>
      </div>

      {error === '昨夜未使用' ? (
        <StateBlock
          kind="empty"
          text="昨夜未使用。"
          action={{ label: '记录昨晚感受', href: '/disconnect' }}
          secondaryAction={{ label: '查看自查', href: '/night' }}
        />
      ) : error ? (
        <StateBlock
          kind="error"
          text="这次没加载出来，可以稍后再试。"
          action={{ label: '重试', onClick: () => void loadMorning() }}
          secondaryAction={{ label: '转人工', href: '/handoff' }}
        />
      ) : report ? (
        <SummaryCard
          title={`昨夜 · ${report.nightDate}`}
          isPlaceholder={report.isPlaceholder}
          metrics={[
            { label: '使用', value: report.usage ?? missingMetricText(report.branch) },
            { label: 'AHI', value: report.ahi ?? missingMetricText(report.branch) },
            { label: '漏气', value: report.leakP95 ?? missingMetricText(report.branch) },
          ]}
          conclusion={
            report.branch === 'normal'
              ? report.grade
                ? `${report.gradeLabel}${report.reasons.length > 0 ? '：' + report.reasons[0]!.detail : ''}`
                : '数据不完整，不出结论。'
              : report.lines.slice(1).join(' ')
          }
          primaryAction="看详情"
          onPrimary={() => router.push('/reports/morning')}
          sampleNote={report.quality === 'B' ? `基于 ${report.sampleNights} 晚` : undefined}
          grade={report.grade}
          gradeLabel={report.gradeLabel}
        />
      ) : (
        <StateBlock kind="loading" />
      )}

      <div className="flex justify-end">
        <Link href="/reports/trace?scope=morning" className="text-meta text-ink-600 underline">
          昨夜结论的依据
        </Link>
      </div>

      {churn?.signal && churn.care ? (
        <Section title="最近戴机少了些">
          <p>{churn.care.text}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {churn.care.options.map((option) => (
              <Link
                key={option}
                href={`/chat?q=${encodeURIComponent(option)}`}
                className="min-h-touch rounded border border-line-strong px-3 py-2 text-sm"
              >
                {option}
              </Link>
            ))}
            <Link
              href="/handoff"
              className="min-h-touch rounded border border-line-strong px-3 py-2 text-sm text-ink-600"
            >
              找人工同事
            </Link>
          </div>
          <p className="mt-1 text-meta text-ink-600">
            只问这一次；{churn.ticket ? `随访工单 ${churn.ticket.id} 待确认。` : '人工随访工单将随关切生成。'}
          </p>
        </Section>
      ) : null}

      <Section title="今夜待办">
        <ul className="space-y-1">
          <li>✓ 睡前就绪清单</li>
          <li>○ 侧卧提醒</li>
        </ul>
        <div className="mt-2 flex flex-wrap gap-2">
          <Link href="/prewear" className="rounded border border-line-strong px-2 py-1 text-sm">
            佩戴前卡点
          </Link>
          <Link href="/night" className="rounded border border-line-strong px-2 py-1 text-sm">
            夜间不舒服
          </Link>
          <Link href="/setup" className="rounded border border-line-strong px-2 py-1 text-sm">
            配对与自检
          </Link>
          <Link href="/readiness" className="rounded border border-line-strong px-2 py-1 text-sm">
            睡前清单
          </Link>
          <Link href="/disconnect" className="rounded border border-line-strong px-2 py-1 text-sm">
            昨夜摘机
          </Link>
        </div>
      </Section>

      <Section title="快捷提问">
        <div className="flex flex-wrap gap-2">
          <Link href="/chat?q=昨晚漏气为什么高" className="rounded border border-line-strong px-2 py-1 text-sm">
            昨晚漏气为什么高
          </Link>
          <Link href="/chat?q=AHI 4.1 算好吗" className="rounded border border-line-strong px-2 py-1 text-sm">
            AHI 4.1 算好吗
          </Link>
          <Link
            href={`/chat?q=${encodeURIComponent('睡不着，怎么办')}`}
            className="rounded border border-line-strong px-2 py-1 text-sm"
          >
            睡不着，试试呼吸练习
          </Link>
          <Link href="/reports/visit-pack" className="rounded border border-line-strong px-2 py-1 text-sm">
            复诊材料
          </Link>
        </div>
      </Section>

      <Section title="能力入口">
        <div className="grid grid-cols-[repeat(auto-fit,minmax(6.5rem,1fr))] gap-2">
          {CAPABILITIES.map((c) => (
            <Link
              key={c.label}
              href={c.href}
              className="min-h-touch rounded border border-line-strong px-2 py-2 text-center text-sm"
            >
              {c.label}
            </Link>
          ))}
        </div>
        <p className="mt-1 text-meta text-ink-600">第 6 项入口即下方输入框。</p>
      </Section>

      <Disclaimer text={disclaimerText('SA-1')} />

      <Link
        href="/chat"
        className="sticky bottom-4 mt-2 min-h-touch rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm text-ink-600"
      >
        问点什么…
      </Link>
    </main>
  )
}
