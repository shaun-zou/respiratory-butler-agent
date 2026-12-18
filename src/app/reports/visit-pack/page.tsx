'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { parseVisitPackPreview, type VisitPackPreviewState } from '@/lib/scenarios/visit-pack'
import { PlaceholderBadge } from '@/components/PlaceholderBadge'
import { StateBlock } from '@/components/cards'
import type { CopyCohort } from '@/lib/copy/visit-copy'

type LoadState = VisitPackPreviewState

interface ExportFailure {
  fallback: string[]
  notice: string
  ticket: { id: string; status: string; topic: string; priority: string }
}

/** 页面文案分支：显式 cohort > 演示 cookie（none=未就诊 / has=已治疗）> 未知中性 */
function resolveCohort(): CopyCohort {
  if (typeof window === 'undefined') return 'unknown'
  const param = new URLSearchParams(window.location.search).get('cohort')
  if (param === 'PB-1' || param === 'PB-2' || param === 'PB-3') return param
  const cookie = document.cookie
  if (/(?:^|;\s*)rb_cohort=none(?:;|$)/.test(cookie)) return 'PB-3'
  if (/(?:^|;\s*)rb_cohort=has(?:;|$)/.test(cookie)) return 'PB-2'
  return 'unknown'
}

export default function VisitPackPage() {
  const [state, setState] = useState<LoadState | null>(null)
  const [cohort, setCohort] = useState<CopyCohort>('unknown')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  /** 重试用：变更即重新拉取，避免整页刷新丢上下文 */
  const [reloadKey, setReloadKey] = useState(0)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [revisitDate, setRevisitDate] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [failure, setFailure] = useState<ExportFailure | null>(null)

  const load = useCallback(async () => {
    const c = resolveCohort()
    setCohort(c)
    setLoading(true)
    setError(null)
    setState(null)
    try {
      const res = await fetch(`/api/reports/visit-pack?subjective=1&cohort=${c}`)
      // 5xx / 非 JSON / 缺 sections 都按失败处理，给出重试与返回出口，不进入渲染崩溃
      const body: unknown = await res.json().catch(() => null)
      const data = parseVisitPackPreview(res.status, body)
      setState(data)
      setSelected(new Set(data.pack.defaultSelectedFields))
      setRevisitDate(data.pack.revisit.date ?? '')
      setConfirmed(data.pack.revisit.confirmed && !data.pack.revisit.estimated)
    } catch {
      setError('材料这次没加载出来，可以重试，或先返回首页。')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load, reloadKey])

  const allRows = useMemo(() => state?.pack?.sections.flatMap((s) => s.rows) ?? [], [state])

  const toggle = (label: string) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(label)) next.delete(label)
      else next.add(label)
      return next
    })
  }

  const exportPack = async (format: 'json' | 'html', simulateFailure = false) => {
    setMessage(null)
    setFailure(null)
    let data: {
      ok?: boolean
      content?: string
      error?: string
      needConfirm?: boolean
      estimatedDate?: string | null
      fallback?: string[]
      notice?: string
      ticket?: ExportFailure['ticket']
    }
    try {
      const res = await fetch('/api/reports/visit-pack', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          sessionId: 's-visit-pack',
          cohort,
          format,
          fields: [...selected],
          revisitDate: revisitDate || null,
          revisitConfirmed: confirmed,
          simulateFailure,
          reason: simulateFailure ? '导出或分享失败' : undefined,
        }),
      })
      data = await res.json()
    } catch {
      // 网络或渲染异常也走兜底：生成人工服务单并给替代路径
      if (!simulateFailure) {
        await exportPack(format, true)
        return
      }
      setMessage('导出没成功，请稍后重试。')
      return
    }
    if (data.needConfirm) {
      setMessage(
        data.notice ??
          (cohort === 'PB-1' || cohort === 'PB-2'
            ? `按常见复诊间隔估算为 ${data.estimatedDate ?? '—'}，请先确认复诊日。`
            : `按常见就诊间隔估算为 ${data.estimatedDate ?? '—'}，日期可稍后确认。`),
      )
      return
    }
    if (data.error) {
      setMessage(data.error)
      return
    }
    if (data.ok === false && data.fallback) {
      setFailure({ fallback: data.fallback, notice: data.notice ?? '', ticket: data.ticket! })
      return
    }
    if (!data.content) return
    const type = format === 'html' ? 'text/html' : 'application/json'
    const blob = new Blob([data.content], { type })
    const url = URL.createObjectURL(blob)
    if (format === 'html') window.open(url, '_blank')
    else {
      const a = document.createElement('a')
      a.href = url
      a.download = 'visit-pack.json'
      a.click()
    }
    setMessage('已按勾选字段导出。')
  }

  if (error) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-3 px-4 py-6">
        <StateBlock
          kind="error"
          title="材料没加载出来"
          text={error}
          action={{ label: '重试', onClick: () => setReloadKey((k) => k + 1) }}
          secondaryAction={{ label: '返回首页', href: '/' }}
        />
        <Link href="/handoff" className="min-h-touch text-sm text-ink-600 underline">
          转人工服务
        </Link>
      </main>
    )
  }
  if (loading || !state) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-3 px-4 py-6" aria-busy="true">
        <div className="h-16 animate-pulse rounded-card bg-surface-2" />
        <div className="h-24 animate-pulse rounded-card bg-surface-2" />
      </main>
    )
  }

  const { pack } = state
  const copy = pack.copy

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-4 px-4 py-6">
      <header className="flex items-center justify-between">
        <h1 className="text-xl font-semibold text-ink-900">
          {copy.pageTitle}
          <PlaceholderBadge />
        </h1>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => window.print()}
            className="min-h-touch rounded border border-line-strong px-3 text-sm text-ink-700"
          >
            {copy.printButton}
          </button>
          <Link href="/" className="inline-flex min-h-touch items-center text-sm text-ink-500">
            回首页
          </Link>
        </div>
      </header>

      <p className="text-sm text-ink-600">{copy.subtitle}</p>

      <p className="print-only text-meta text-ink-600">{copy.printHeader}</p>

      {/* 身份字段未勾选时整块不打印：脱敏身份也不落到纸面（AC-31） */}
      <section
        className={`rounded-card border border-line bg-surface p-4 text-sm text-ink-700${
          selected.has('身份信息') ? '' : ' print-hide'
        }`}
      >
        <p>
          用户 {pack.identity.masked}｜计算方式版本 {pack.ruleVersion}
        </p>
        <p className="mt-1 text-meta text-ink-600">{pack.revisit.note}</p>
        {/* 身份字段只读脱敏：不暴露内部里程碑编号 */}
        <p className="mt-2 text-meta text-ink-600">
          身份信息（已脱敏）｜当前版本仅支持脱敏显示；全名将在隐私审核完成后开放。当前值 {pack.identity.masked}
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <input
            aria-label={copy.dateLabel}
            type="date"
            value={revisitDate}
            onChange={(e) => setRevisitDate(e.target.value)}
            className="min-h-touch rounded border border-line-strong px-2 text-sm"
          />
          <button
            type="button"
            onClick={() => setConfirmed(true)}
            className="min-h-touch rounded border border-line-strong px-3 text-sm"
          >
            {confirmed ? copy.dateConfirmed : copy.dateConfirm}
          </button>
        </div>
      </section>

      {pack.sections.map((section) => (
        <section
          key={section.key}
          className={`rounded-card border border-line bg-surface p-4${section.key === 'trend' ? ' print-trend' : ''}`}
        >
          <h2 className="text-heading text-ink-900">{section.title}</h2>
          <ul className="mt-2 space-y-2">
            {section.rows.map((row) => {
              const sensitive = pack.sensitiveFields.includes(row.label)
              return (
                <li
                  key={`${section.key}-${row.label}`}
                  className={`flex flex-wrap items-start gap-x-2 gap-y-1 text-sm${selected.has(row.label) ? '' : ' print-hide'}`}
                >
                  <input
                    aria-label={`勾选 ${row.label}`}
                    type="checkbox"
                    checked={selected.has(row.label)}
                    onChange={() => toggle(row.label)}
                    className="mt-1 h-4 w-4"
                  />
                  <span className="shrink-0 text-ink-500">
                    {row.label}
                    {sensitive ? <span className="ml-1 text-meta text-watch-700">默认不勾选</span> : null}
                  </span>
                  <span className="min-w-0 flex-1 text-ink-900">{row.value}</span>
                </li>
              )
            })}
          </ul>
        </section>
      ))}

      <p className="no-print text-meta text-ink-600">已勾选 {selected.size} / {allRows.length} 项字段</p>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={selected.size === 0}
          onClick={() => exportPack('json')}
          className="min-h-touch rounded bg-brand-700 px-4 text-sm text-white disabled:opacity-40"
        >
          {copy.exportJson}
        </button>
        <button
          type="button"
          disabled={selected.size === 0}
          onClick={() => exportPack('html')}
          className="min-h-touch rounded border border-line-strong px-4 text-sm disabled:opacity-40"
        >
          打印版（PDF）
        </button>
        <button
          type="button"
          onClick={() => exportPack('json', true)}
          className="min-h-touch rounded border border-watch-700/50 px-4 text-sm text-watch-700"
        >
          {copy.exportFailure}
        </button>
      </div>
      <p className="no-print text-meta text-ink-600">{copy.exportHint}</p>

      {message ? <p className="no-print text-sm text-ink-700">{message}</p> : null}

      {failure ? (
        <section className="no-print rounded-lg border border-watch-700/40 bg-watch-50 p-3 text-sm text-watch-700">
          <p>{failure.notice}</p>
          <p className="mt-1">替代路径：</p>
          <ul className="mt-1 list-disc pl-5">
            {failure.fallback.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
          <Link href="/handoff" className="mt-2 inline-flex min-h-touch items-center underline">
            去人工服务单确认（{failure.ticket.id}）
          </Link>
        </section>
      ) : null}

      <p className="text-meta text-ink-600">{pack.sourceStatement}</p>
      <p className="text-meta text-ink-600">{pack.aiDisclosure}</p>
    </main>
  )
}
