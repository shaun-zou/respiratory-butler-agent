'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import type { VisitPack } from '@/lib/scenarios/visit-pack'
import { PlaceholderBadge } from '@/components/PlaceholderBadge'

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
  /** 身份默认脱敏；开启显示全名需二次确认（§5.2.5） */
  const [showFullName, setShowFullName] = useState(false)
  const [confirmFullName, setConfirmFullName] = useState(false)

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

  if (error) return <main className="p-6 text-sm text-ink-700">{error}</main>
  if (!state) return <main className="p-6 text-sm text-ink-500">加载中…</main>

  const { pack } = state

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-4 px-4 py-6">
      <header className="flex items-center justify-between">
        <h1 className="text-xl font-semibold text-ink-900">
          复诊材料
          <PlaceholderBadge />
        </h1>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => window.print()}
            className="min-h-touch rounded border border-line-strong px-3 text-sm text-ink-700"
          >
            打印这一页
          </button>
          <Link href="/" className="text-sm text-ink-500">
            回首页
          </Link>
        </div>
      </header>

      <p className="print-only text-meta text-ink-600">
        复诊材料打印版 · 示例数据，待审核 · 数据来源：设备端口径，非诊断结论。
      </p>

      <section className="rounded-card border border-line bg-surface p-4 text-sm text-ink-700">
        <p>
          用户 {pack.identity.masked}｜规则版本 {pack.ruleVersion}
        </p>
        <p className="mt-1 text-meta text-ink-600">
          {pack.revisit.note}
          {pack.revisit.estimated ? '（按处方周期估算）' : ''}
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <span className="text-meta text-ink-600">身份 {pack.identity.masked}（已脱敏）</span>
          {confirmFullName ? (
            <>
              <span className="text-meta text-watch-700">开启后姓名会出现在导出材料里，确认？</span>
              <button
                type="button"
                onClick={() => {
                  setShowFullName(true)
                  setConfirmFullName(false)
                }}
                className="min-h-touch rounded border border-line-strong px-3 text-meta text-ink-700"
              >
                确认显示全名
              </button>
              <button
                type="button"
                onClick={() => setConfirmFullName(false)}
                className="min-h-touch rounded border border-line-strong px-3 text-meta text-ink-700"
              >
                取消
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmFullName(true)}
              className="min-h-touch rounded border border-line-strong px-3 text-meta text-ink-700"
            >
              {showFullName ? '已开启显示全名' : '显示全名'}
            </button>
          )}
        </div>
        {showFullName ? (
          <p className="mt-1 text-meta text-watch-700">
            本机演示数据不存全名，导出仍按脱敏显示；是否展示全名待合规确认。
          </p>
        ) : null}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <input
            aria-label="复诊日"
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
            {confirmed ? '复诊日已确认' : '确认复诊日'}
          </button>
        </div>
      </section>

      {pack.sections.map((section) => (
        <section key={section.key} className="rounded-card border border-line bg-surface p-4">
          <h2 className="text-sm font-medium text-ink-500">{section.title}</h2>
          <ul className="mt-2 space-y-2">
            {section.rows.map((row) => {
              const sensitive = pack.sensitiveFields.includes(row.label)
              return (
                <li key={`${section.key}-${row.label}`} className="flex flex-wrap items-start gap-x-2 gap-y-1 text-sm">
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

      <p className="text-meta text-ink-600">已勾选 {selected.size} / {allRows.length} 项字段</p>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={selected.size === 0}
          onClick={() => exportPack('json')}
          className="min-h-touch rounded bg-brand-700 px-4 text-sm text-white disabled:opacity-40"
        >
          导出 JSON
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
          模拟导出失败
        </button>
      </div>
      <p className="text-meta text-ink-600">至少勾选 1 项才能导出；导出失败会给分享链接与工单两条替代路径。</p>

      {message ? <p className="text-sm text-ink-700">{message}</p> : null}

      {failure ? (
        <section className="rounded-lg border border-watch-700/40 bg-watch-50 p-3 text-sm text-watch-700">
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

      <p className="text-meta text-ink-600">{pack.sourceStatement}</p>
      <p className="text-meta text-ink-600">{pack.aiDisclosure}</p>
    </main>
  )
}
