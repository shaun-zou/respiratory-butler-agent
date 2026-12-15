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

/**
 * PG-01 首页（WF-01，设计规范 §4.4/§4.6/§5.1，PRD WF-01/AC-13）。
 * 分区顺序固定：摘要 → 今夜待办 → 快捷提问 → 能力入口 → 输入框 + SA-1。
 * 页面只消费规则引擎结论，不在前端重算分档与数值（PRD「判定不交给模型」）。
 */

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

/** 5 个能力入口 + 状态文案；落点按 §4.4，未开通项不灰置、可点开说明 */
const CAPABILITIES = [
  { href: '/readiness', label: '智能准备', status: '3 组 5 项' },
  { href: '/using', label: '实时监测', status: '设备运行中' },
  { href: '/reports/morning', label: '报告', status: '与首页同源' },
  { href: '/reports/visit-pack', label: '慢病管理', status: '复诊材料' },
  { href: '/capabilities', label: '生活方式', status: '首发版本不含' },
] as const

/** 今夜待办 ≤3 条，按「安全 > 时间紧 > 依从」排序（§5.1.2） */
const TODOS = [
  { label: '睡前就绪清单', detail: '3/5', action: '去完成', href: '/readiness' },
  { label: '面罩贴合检查', detail: '戴上前后各一次', action: '看步骤', href: '/prewear' },
  { label: '23:30 后免打扰', detail: '已开启', action: '查看', href: '/messages' },
] as const

/** 快捷提问：2–4 条完整问句，点击直接进对话并带上问题（§5.1.2） */
const QUICK_ASKS = ['昨晚漏气为什么高', 'AHI 4.1 算好吗', '这周趋势怎么样'] as const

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
  const [greeting, setGreeting] = useState('你好')
  const [dateLabel, setDateLabel] = useState('')
  const [draft, setDraft] = useState('')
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
    // 问候按当地时段切换；首帧统一「你好」，避免服务端与客户端时间不一致导致水合差异
    const now = new Date()
    const hour = now.getHours()
    setGreeting(hour < 11 ? '早上好' : hour < 18 ? '下午好' : '晚上好')
    setDateLabel(`${now.getMonth() + 1}月${now.getDate()}日 ${'日一二三四五六'[now.getDay()]}`)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function submitAsk(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const q = draft.trim()
    if (q.length === 0) return
    router.push(`/chat?q=${encodeURIComponent(q)}`)
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col gap-4 px-4 py-6">
      <header className="flex min-h-topbar items-center justify-between gap-2">
        <div className="min-w-0">
          <h1 className="text-title text-ink-900">
            {greeting}，阿宁
            <PlaceholderBadge />
          </h1>
          {dateLabel ? <p className="text-meta text-ink-600">{dateLabel}</p> : null}
        </div>
        <div className="flex items-center gap-1">
          <Link
            href="/messages"
            aria-label="消息中心"
            className="inline-flex min-h-touch min-w-touch items-center justify-center text-body-sm text-ink-600"
          >
            🔔
          </Link>
          <Link
            href="/settings/profile"
            aria-label="设置"
            className="inline-flex min-h-touch min-w-touch items-center justify-center text-body-sm text-ink-600"
          >
            ⚙
          </Link>
        </div>
      </header>

      {error === '昨夜未使用' ? (
        <StateBlock
          kind="empty"
          text="昨夜未使用。"
          action={{ label: '记录昨晚感受', href: '/disconnect' }}
          secondaryAction={{ label: '查看自查', href: '/night' }}
        />
      ) : error ? (
        <StateBlock
          kind="degraded"
          text="这次没生成好，我换个说法。"
          action={{ label: '重试', onClick: () => void loadMorning() }}
          secondaryAction={{ label: '问问助手', href: '/chat' }}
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
          onTrace={() => router.push('/reports/trace?scope=morning')}
          sampleNote={report.quality === 'B' ? `基于 ${report.sampleNights} 晚` : undefined}
          grade={report.grade}
          gradeLabel={report.gradeLabel}
        />
      ) : (
        <StateBlock kind="loading" />
      )}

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
        <ul className="space-y-2">
          {TODOS.map((todo) => (
            <li
              key={todo.label}
              className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2 last:border-0"
            >
              <span>
                <span className="text-sm text-ink-900">{todo.label}</span>
                <span className="ml-2 text-meta text-ink-600">{todo.detail}</span>
              </span>
              <Link
                href={todo.href}
                className="min-h-touch rounded border border-line-strong px-3 py-2 text-sm text-ink-700"
              >
                {todo.action}
              </Link>
            </li>
          ))}
        </ul>
        <div className="mt-2 flex flex-wrap gap-2">
          <Link href="/night" className="min-h-touch rounded border border-line-strong px-2 py-1 text-sm">
            夜间不舒服
          </Link>
          <Link href="/setup" className="min-h-touch rounded border border-line-strong px-2 py-1 text-sm">
            配对与自检
          </Link>
        </div>
      </Section>

      <Section title="快捷提问">
        <div className="flex flex-wrap gap-2">
          {QUICK_ASKS.map((q) => (
            <Link
              key={q}
              href={`/chat?q=${encodeURIComponent(q)}`}
              className="min-h-touch rounded border border-line-strong px-3 py-2 text-sm"
            >
              {q}
            </Link>
          ))}
        </div>
      </Section>

      <Section title="能力入口">
        <ul className="grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] gap-2">
          {CAPABILITIES.map((c) => (
            <li key={c.label}>
              <Link
                href={c.href}
                className="flex min-h-touch flex-col justify-center rounded border border-line-strong px-2 py-2 text-sm"
              >
                <span className="text-ink-900">{c.label}</span>
                <span className="text-meta text-ink-600">{c.status}</span>
              </Link>
            </li>
          ))}
        </ul>
        <p className="mt-1 text-meta text-ink-600">第 6 项入口即下方输入框。</p>
      </Section>

      <form
        onSubmit={submitAsk}
        className="sticky bottom-0 mt-2 flex flex-wrap items-center gap-2 bg-canvas pb-2 pt-2"
      >
        <label htmlFor="home-ask" className="sr-only">
          问点什么
        </label>
        <input
          id="home-ask"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="问点什么…"
          className="min-h-input min-w-0 flex-1 rounded-control border border-line-strong bg-surface px-3 text-body-sm text-ink-900"
        />
        <button
          type="submit"
          className="inline-flex min-h-touch items-center rounded-control bg-brand-700 px-4 text-body-sm font-medium text-white"
        >
          发送
        </button>
        <div className="w-full">
          <Disclaimer text={disclaimerText('SA-1', { short: true })} />
        </div>
      </form>
    </main>
  )
}
