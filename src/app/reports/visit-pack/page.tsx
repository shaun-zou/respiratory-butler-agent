'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import {
  IDENTITY_FIELD,
  parseVisitPackPreview,
  type VisitPackPreviewState,
} from '@/lib/scenarios/visit-pack'
import { PlaceholderBadge } from '@/components/PlaceholderBadge'
import { StateBlock } from '@/components/cards'
import { AppBar } from '@/components/AppBar'
import { Icon } from '@/components/Icon'
import { SLOW_LOAD_MS, SLOW_LOAD_NOTICE, isTimeoutError } from '@/lib/ui/fetch'
import type { CopyCohort } from '@/lib/copy/visit-copy'

type LoadState = VisitPackPreviewState

interface ExportFailure {
  fallback: string[]
  notice: string
  ticket: { id: string; status: string; topic: string; priority: string }
}

/** 导出失败（5xx / 超时 / 网络）时的可读兜底，必须带重试、转人工与返回出口 */
interface ExportIssue {
  text: string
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
  const [exportIssue, setExportIssue] = useState<ExportIssue | null>(null)
  /** 重试沿用上一次导出格式，避免「打印版」失败后重试成 JSON */
  const lastFormat = useRef<'json' | 'html'>('json')

  const load = useCallback(async () => {
    const c = resolveCohort()
    setCohort(c)
    setLoading(true)
    setError(null)
    setState(null)
    // 慢网 12s 兜底：超时即中止并给重试/返回/转人工，不能一直停在骨架
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), SLOW_LOAD_MS)
    try {
      const res = await fetch(`/api/reports/visit-pack?subjective=1&cohort=${c}`, {
        signal: controller.signal,
      })
      // 5xx / 非 JSON / 缺 sections 都按失败处理，给出重试与返回出口，不进入渲染崩溃
      const body: unknown = await res.json().catch(() => null)
      const data = parseVisitPackPreview(res.status, body)
      setState(data)
      setSelected(new Set(data.pack.defaultSelectedFields))
      setRevisitDate(data.pack.revisit.date ?? '')
      setConfirmed(data.pack.revisit.confirmed && !data.pack.revisit.estimated)
    } catch (e) {
      setError(isTimeoutError(e) ? SLOW_LOAD_NOTICE : '材料这次没加载出来，可以重试，或先返回首页。')
    } finally {
      clearTimeout(timer)
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load, reloadKey])

  const allRows = useMemo(() => state?.pack?.sections.flatMap((s) => s.rows) ?? [], [state])
  /** 预览与打印版同一口径：只保留有勾选字段的分组，身份字段勾选后才出现脱敏用户行 */
  const printedSections = useMemo(
    () =>
      state?.pack?.sections
        .map((section) => ({ ...section, rows: section.rows.filter((row) => selected.has(row.label)) }))
        .filter((section) => section.rows.length > 0) ?? [],
    [state, selected],
  )
  const identitySelected = printedSections.some((section) =>
    section.rows.some((row) => row.label === IDENTITY_FIELD),
  )

  const toggle = (label: string) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(label)) next.delete(label)
      else next.add(label)
      return next
    })
  }

  const exportPack = async (format: 'json' | 'html', simulateFailure = false) => {
    lastFormat.current = format
    setMessage(null)
    setFailure(null)
    setExportIssue(null)
    let data: {
      ok?: boolean
      content?: string
      error?: string
      needConfirm?: boolean
      estimatedDate?: string | null
      fallback?: string[]
      notice?: string
      ticket?: ExportFailure['ticket']
    } = {}
    // 慢网同样 12s 兜底：超时按失败处理，给重试与转人工出口
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), SLOW_LOAD_MS)
    try {
      const res = await fetch('/api/reports/visit-pack', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        signal: controller.signal,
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
      // 5xx 不把服务端原文（如 boom）摊给用户；不承诺已创建记录，只给可达的转人工入口
      if (res.status >= 500) {
        setExportIssue({ text: '导出没成功，可以重试；也可以转人工，我们帮你整理。' })
        return
      }
      data = (await res.json().catch(() => ({}))) as typeof data
    } catch (e) {
      // 超时或网络异常直接给可达出口，不再二次请求兜底，避免 12s 等成 24s
      setExportIssue({
        text: isTimeoutError(e)
          ? '导出等太久了，已停止等待。可以重试，也可以转人工。'
          : '导出没成功，请稍后重试；也可以转人工，我们帮你整理。',
      })
      return
    } finally {
      clearTimeout(timer)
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
    // 只透出业务校验文案（字符串），其余一律换成可读说明
    if (typeof data.error === 'string') {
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
        <Link href="/handoff" className="min-h-touch text-sm text-ink-600 underline transition-colors duration-[120ms] active:bg-surface-2">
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
      <div className="no-print">
        <AppBar
          title={copy.pageTitle}
          backHref="/"
          backLabel="首页"
          right={
            <button
              type="button"
              onClick={() => window.print()}
              aria-label={copy.printButton}
              className="inline-flex min-h-touch min-w-touch items-center justify-center rounded-control text-ink-600 transition-colors duration-[120ms] active:bg-surface-2"
            >
              <Icon name="print" />
            </button>
          }
        />
      </div>

      <p className="text-sm text-ink-600">
        {copy.subtitle}
        <PlaceholderBadge />
      </p>

      {/* 屏幕端 A4 预览：字段、顺序与打印版一致，只展示已勾选内容；不参与打印与导出 */}
      <section className="no-print rounded-card border border-line bg-surface p-3" aria-label="A4 打印预览">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-heading text-ink-900">打印预览</h2>
          <span className="text-meta text-ink-600">A4 · 16mm · 黑白</span>
        </div>
        <div className="mx-auto mt-3 w-full max-w-[210mm] rounded-card border border-line-strong bg-white p-4 text-ink-900">
          <p className="text-heading font-semibold">
            {pack.title}
            <PlaceholderBadge />
          </p>
          <p className="mt-1 text-meta text-ink-600">
            {identitySelected ? `用户 ${pack.identity.masked}｜` : ''}生成时间 {pack.generatedAt}｜计算方式版本{' '}
            {pack.ruleVersion}｜示例数据，待审核｜版式 {pack.layout.text}
            {pack.layout.badge ? `（${pack.layout.badge}）` : ''}
          </p>
          {pack.revisit.date ? (
            <p className="mt-1 text-meta text-ink-600">
              {copy.headerDateLabel} {pack.revisit.date}
              {pack.revisit.estimated
                ? `（${copy.estimateNote}，${pack.revisit.confirmed ? '已确认' : '待确认'}）`
                : ''}
            </p>
          ) : null}

          {printedSections.length === 0 ? (
            <p className="mt-3 text-meta text-ink-600">还没有勾选字段，先在下文勾选要带到门诊的材料。</p>
          ) : (
            <div className="mt-3 space-y-3">
              {printedSections.map((section) => (
                <div key={section.key}>
                  <p className="text-meta font-medium text-ink-700">{section.title}</p>
                  <ul className="mt-1 space-y-1">
                    {section.rows
                      .filter((row) => selected.has(row.label))
                      .map((row) => (
                        <li key={`${section.key}-${row.label}`} className="flex flex-wrap gap-x-2 gap-y-1 text-meta">
                          {/* 字段名可换行：320 + 1.5 倍字号下不再把值列挤到放不下「27/27」 */}
                          <span className="min-w-0 break-words text-ink-600">{row.label}</span>
                          <span className="min-w-0 flex-1 break-words">{row.value}</span>
                        </li>
                      ))}
                  </ul>
                </div>
              ))}
            </div>
          )}

          <p className="mt-3 text-meta text-ink-600">{pack.sourceStatement}</p>
          <p className="mt-1 text-meta text-ink-600">{pack.aiDisclosure}</p>
          <p className="mt-2 border-t border-line pt-1 text-meta text-ink-600">
            样本数 {pack.printFooter.samples}｜最近上报 {pack.printFooter.lastUpdate}｜计算方式版本{' '}
            {pack.printFooter.ruleVersion}
          </p>
        </div>
        <p className="mt-2 text-meta text-ink-600">打印时只保留已勾选字段，隐藏按钮与未选项。</p>
      </section>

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
            className="min-h-touch rounded-control border border-line-strong px-2 text-sm"
          />
          <button
            type="button"
            onClick={() => setConfirmed(true)}
            className="min-h-touch rounded-control border border-line-strong px-3 text-sm transition-colors duration-[120ms] active:bg-surface-2"
          >
            {confirmed ? copy.dateConfirmed : copy.dateConfirm}
          </button>
        </div>
      </section>

      {pack.sections.map((section) => {
        // 整组都没勾选时，打印连分组标题一起隐藏，避免纸面出现空板块
        const emptyForPrint = section.rows.every((row) => !selected.has(row.label))
        return (
          <section
            key={section.key}
            className={`rounded-card border border-line bg-surface p-4${section.key === 'trend' ? ' print-trend' : ''}${
              emptyForPrint ? ' print-hide' : ''
            }`}
          >
            <h2 className="text-heading text-ink-900">{section.title}</h2>
            <ul className="mt-2 space-y-2">
              {section.rows.map((row) => {
                const sensitive = pack.sensitiveFields.includes(row.label)
                return (
                  <li
                    key={`${section.key}-${row.label}`}
                    className={`text-sm${selected.has(row.label) ? '' : ' print-hide'}`}
                  >
                    {/* 整行 label 是可点区（≥44pt），小方块只做视觉勾选指示 */}
                    <label className="flex min-h-touch cursor-pointer flex-wrap items-start gap-x-2 gap-y-1 py-1">
                      <input
                        aria-label={`勾选 ${row.label}`}
                        type="checkbox"
                        checked={selected.has(row.label)}
                        onChange={() => toggle(row.label)}
                        className="mt-0.5 h-5 w-5 shrink-0 accent-brand-700"
                      />
                      <span className="min-w-0 break-words text-ink-600">
                        {row.label}
                        {sensitive ? <span className="ml-1 text-meta text-watch-700">默认不勾选</span> : null}
                      </span>
                      <span className="min-w-0 flex-1 break-words text-ink-900">{row.value}</span>
                    </label>
                  </li>
                )
              })}
            </ul>
          </section>
        )
      })}

      <p className="no-print text-meta text-ink-600">已勾选 {selected.size} / {allRows.length} 项字段</p>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={selected.size === 0}
          onClick={() => exportPack('json')}
          className="min-h-touch rounded-control bg-brand-700 px-4 text-sm text-white disabled:opacity-40 transition-colors duration-[120ms] active:bg-brand-800"
        >
          {copy.exportJson}
        </button>
        <button
          type="button"
          disabled={selected.size === 0}
          onClick={() => exportPack('html')}
          className="min-h-touch rounded-control border border-line-strong px-4 text-sm disabled:opacity-40 transition-colors duration-[120ms] active:bg-surface-2"
        >
          打印版（PDF）
        </button>
        <button
          type="button"
          onClick={() => exportPack('json', true)}
          className="min-h-touch rounded-control border border-watch-700/50 px-4 text-sm text-watch-700 transition-colors duration-[120ms] active:bg-watch-700/10"
        >
          {copy.exportFailure}
        </button>
      </div>
      <p className="no-print text-meta text-ink-600">{copy.exportHint}</p>

      {message ? <p className="no-print text-sm text-ink-700">{message}</p> : null}

      {exportIssue ? (
        <section
          role="status"
          className="no-print rounded-card border border-watch-700/40 bg-watch-50 p-3 text-sm text-watch-700"
        >
          <p>{exportIssue.text}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void exportPack(lastFormat.current)}
              className="inline-flex min-h-touch items-center rounded-control border border-watch-700/50 px-3 transition-colors duration-[120ms] active:bg-watch-50"
            >
              重试导出
            </button>
            <Link
              href="/handoff"
              className="inline-flex min-h-touch items-center rounded-control border border-watch-700/50 px-3 transition-colors duration-[120ms] active:bg-watch-50"
            >
              转人工
            </Link>
            <Link
              href="/"
              className="inline-flex min-h-touch items-center rounded-control border border-watch-700/50 px-3 transition-colors duration-[120ms] active:bg-watch-50"
            >
              返回首页
            </Link>
          </div>
        </section>
      ) : null}

      {failure ? (
        <section className="no-print rounded-card border border-watch-700/40 bg-watch-50 p-3 text-sm text-watch-700">
          <p>{failure.notice}</p>
          <p className="mt-1">替代路径：</p>
          <ul className="mt-1 list-disc pl-5">
            {failure.fallback.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
          <Link href="/handoff" className="mt-2 inline-flex min-h-touch items-center underline transition-colors duration-[120ms] active:bg-surface-2">
            去人工服务单确认（{failure.ticket.id}）
          </Link>
        </section>
      ) : null}

      <p className="text-meta text-ink-600">{pack.sourceStatement}</p>
      <p className="text-meta text-ink-600">{pack.aiDisclosure}</p>

      {/* 打印页脚：即使只勾选一个字段，纸面也要有样本数、最近上报与计算方式版本 */}
      <footer className="print-only border-t border-line pt-1 text-meta text-ink-600">
        样本数 {pack.printFooter.samples}｜最近上报 {pack.printFooter.lastUpdate}｜计算方式版本{' '}
        {pack.printFooter.ruleVersion}
      </footer>
    </main>
  )
}
