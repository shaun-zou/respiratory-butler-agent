'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import type { VisitPack } from '@/lib/scenarios/visit-pack'

type VisitPackPreview = Omit<VisitPack, 'html'>

interface LoadState {
  pack: VisitPackPreview
  selectedCount: number
  canExport: boolean
}

interface ExportFailure {
  fallback: string[]
  notice: string
  ticket: { id: string; status: string; topic: string; priority: string }
}

export default function VisitPackPage() {
  const [state, setState] = useState<LoadState | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [revisitDate, setRevisitDate] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [failure, setFailure] = useState<ExportFailure | null>(null)

  useEffect(() => {
    fetch('/api/reports/visit-pack?subjective=1')
      .then((r) => r.json())
      .then((d: LoadState) => {
        setState(d)
        setSelected(new Set(d.pack.defaultSelectedFields))
        setRevisitDate(d.pack.revisit.date ?? '')
        setConfirmed(d.pack.revisit.confirmed && !d.pack.revisit.estimated)
      })
      .catch(() => setError('无法加载复诊材料'))
  }, [])

  const allRows = useMemo(() => state?.pack.sections.flatMap((s) => s.rows) ?? [], [state])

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
      // 网络或渲染异常也走兜底：生成客服工单并给替代路径
      if (!simulateFailure) {
        await exportPack(format, true)
        return
      }
      setMessage('导出失败，请稍后重试。')
      return
    }
    if (data.needConfirm) {
      setMessage(`按处方周期估算为 ${data.estimatedDate ?? '—'}，请先确认复诊日。`)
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

  if (error) return <main className="p-6 text-sm text-slate-700">{error}</main>
  if (!state) return <main className="p-6 text-sm text-slate-500">加载中…</main>

  const { pack } = state

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col gap-4 px-4 py-6">
      <header className="flex items-center justify-between">
        <h1 className="text-xl font-semibold text-slate-900">复诊材料</h1>
        <Link href="/" className="text-sm text-slate-500">
          回首页
        </Link>
      </header>

      <section className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-700">
        <p>
          用户 {pack.identity.masked}｜规则版本 {pack.ruleVersion}
        </p>
        <p className="mt-1 text-[12px] text-slate-500">
          {pack.revisit.note}
          {pack.revisit.estimated ? '（按处方周期估算）' : ''}
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <input
            aria-label="复诊日"
            type="date"
            value={revisitDate}
            onChange={(e) => setRevisitDate(e.target.value)}
            className="min-h-[44px] rounded border border-slate-300 px-2 text-sm"
          />
          <button
            type="button"
            onClick={() => setConfirmed(true)}
            className="min-h-[44px] rounded border border-slate-300 px-3 text-sm"
          >
            {confirmed ? '复诊日已确认' : '确认复诊日'}
          </button>
        </div>
      </section>

      {pack.sections.map((section) => (
        <section key={section.key} className="rounded-xl border border-slate-200 bg-white p-4">
          <h2 className="text-sm font-medium text-slate-500">{section.title}</h2>
          <ul className="mt-2 space-y-2">
            {section.rows.map((row) => {
              const sensitive = pack.sensitiveFields.includes(row.label)
              return (
                <li key={`${section.key}-${row.label}`} className="flex items-start gap-2 text-sm">
                  <input
                    aria-label={`勾选 ${row.label}`}
                    type="checkbox"
                    checked={selected.has(row.label)}
                    onChange={() => toggle(row.label)}
                    className="mt-1 h-4 w-4"
                  />
                  <span className="w-24 shrink-0 text-slate-500">
                    {row.label}
                    {sensitive ? <span className="ml-1 text-[11px] text-amber-700">默认不勾选</span> : null}
                  </span>
                  <span className="flex-1 text-slate-800">{row.value}</span>
                </li>
              )
            })}
          </ul>
        </section>
      ))}

      <p className="text-[12px] text-slate-400">已勾选 {selected.size} / {allRows.length} 项字段</p>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => exportPack('json')}
          className="min-h-[44px] rounded bg-slate-900 px-4 text-sm text-white"
        >
          导出 JSON
        </button>
        <button
          type="button"
          onClick={() => exportPack('html')}
          className="min-h-[44px] rounded border border-slate-300 px-4 text-sm"
        >
          打印版（PDF）
        </button>
        <button
          type="button"
          onClick={() => exportPack('json', true)}
          className="min-h-[44px] rounded border border-amber-300 px-4 text-sm text-amber-800"
        >
          模拟导出失败
        </button>
      </div>

      {message ? <p className="text-sm text-slate-700">{message}</p> : null}

      {failure ? (
        <section className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          <p>{failure.notice}</p>
          <p className="mt-1">替代路径：</p>
          <ul className="mt-1 list-disc pl-5">
            {failure.fallback.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
          <Link href="/handoff" className="mt-2 inline-block underline">
            去工单页确认（{failure.ticket.id}）
          </Link>
        </section>
      ) : null}

      <p className="text-[12px] text-slate-400">{pack.sourceStatement}</p>
      <p className="text-[12px] text-slate-400">{pack.aiDisclosure}</p>
    </main>
  )
}
