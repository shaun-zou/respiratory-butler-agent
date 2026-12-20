'use client'

import { Suspense, useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { Disclaimer } from '@/components/Disclaimer'
import { PlaceholderBadge } from '@/components/PlaceholderBadge'
import { Section, StateBlock } from '@/components/cards'
import { disclaimerText } from '@/lib/guard/disclaimers'
import { formatUsage } from '@/lib/rules/metrics'
import { METRIC_KEYS, isMetricKey, type MetricDetailView, type MetricKey } from '@/lib/reports/metric-detail'
import { METRIC_UNIT_LABEL, compactMetricValue } from '@/lib/reports/baseline-client'

const LABEL: Record<MetricKey, string> = { usage: '使用时长', ahi: 'AHI', leak: '漏气' }

function baselineText(metric: MetricKey, value: number): string {
  if (metric === 'usage') return formatUsage(value)
  if (metric === 'leak') return `${value} L/min`
  return String(value)
}

/** PG-03 指标详情（FR-RPT-04/06、FR-MON-13；AC-10/AC-23）。 */
function MetricInner() {
  const params = useSearchParams()
  const router = useRouter()
  const raw = params.get('m') ?? 'ahi'
  const metric: MetricKey = isMetricKey(raw) ? raw : 'ahi'
  const [detail, setDetail] = useState<MetricDetailView | null>(null)
  const [empty, setEmpty] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** 近 14 晚明细默认只展示最近 7 晚，按需展开更早 7 晚（方案 §4.3/§5.3） */
  const [showEarlier, setShowEarlier] = useState(false)

  const load = useCallback(async () => {
    setError(null)
    setDetail(null)
    try {
      const res = await fetch(`/api/reports/metric?metric=${metric}`)
      const data = await res.json()
      if (!res.ok) throw new Error('加载失败')
      if (data.empty) {
        setEmpty(true)
        return
      }
      setEmpty(false)
      setDetail(data.detail as MetricDetailView)
    } catch {
      setError('这次没加载出来，可以稍后再试。')
    }
  }, [metric])

  useEffect(() => {
    void load()
  }, [load])

  // 切换指标时收起更早的夜晚，保持“首屏 7 晚”一致
  useEffect(() => {
    setShowEarlier(false)
  }, [metric])

  // 最近 7 晚在前；展开后补更早 7 晚，不做无限滚动
  const orderedPoints = detail ? [...detail.points].reverse() : []
  const visiblePoints = showEarlier ? orderedPoints : orderedPoints.slice(0, 7)
  // 当前值按「数值 + 单位行」拆分展示（7 小时 39 分 → 7:39），与单位行一致
  const currentText = detail?.current ? compactMetricValue(detail.metric, detail.current) : null

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-4 px-4 py-6">
      <header className="flex items-center justify-between">
        <Link href="/reports/morning" className="inline-flex min-h-touch min-w-touch items-center justify-center text-sm text-ink-600 transition-colors duration-[120ms] active:bg-surface-2">
          ← 晨间摘要
        </Link>
        <h1 className="text-base font-semibold text-ink-900">
          指标详情
          <PlaceholderBadge />
        </h1>
        <Link href="/reports" className="inline-flex min-h-touch min-w-touch items-center justify-center text-sm text-ink-600 transition-colors duration-[120ms] active:bg-surface-2">
          周报
        </Link>
      </header>

      <div className="flex gap-2">
        {METRIC_KEYS.map((key) => (
          <button
            key={key}
            type="button"
            onClick={() => router.replace(`/reports/metric?m=${key}`)}
            className={`min-h-touch flex-1 rounded-control border text-sm ${
              key === metric ? 'border-brand-700 text-ink-900' : 'border-line-strong text-ink-600'
            } transition-colors duration-[120ms] active:bg-surface-2`}
          >
            {LABEL[key]}
          </button>
        ))}
      </div>

      <div className="flex justify-end">
        <Link href={`/reports/trace?scope=metric&m=${metric}`} className="inline-flex min-h-touch items-center text-meta text-ink-600 underline transition-colors duration-[120ms] active:bg-surface-2">
          这条指标的依据
        </Link>
      </div>

      {error ? (
        <StateBlock kind="degraded" text={error} action="重试" onAction={() => void load()} />
      ) : null}
      {!detail && !error && !empty ? (
        <div className="space-y-3" aria-busy="true">
          <div className="h-20 animate-pulse rounded-card bg-surface-2" />
          <div className="h-24 animate-pulse rounded-card bg-surface-2" />
        </div>
      ) : null}

      {empty ? (
        <StateBlock kind="empty" text="还没有可用的治疗夜数据，先完成配对或记录下来。" action="去配对" />
      ) : null}

      {detail ? (
        <>
          <section className="rounded-card border border-line bg-surface p-4">
            <p className="text-meta text-ink-600">最近一夜</p>
            <p className={`mt-1 text-display font-semibold leading-tight ${currentText ? 'text-ink-900' : 'text-ink-600'}`}>
              {currentText ?? '无有效数据'}
            </p>
            <p className="mt-1 text-meta text-ink-600">
              {detail.label}
              {METRIC_UNIT_LABEL[detail.metric]}
            </p>
            <p className="mt-2 text-sm text-ink-900">{detail.trend.text}</p>
            {/* 基线对照紧跟当前值：数值来自规则引擎，前端只排版（AC-23） */}
            <p className="mt-1 text-sm text-ink-700">
              个体基线 {baselineText(detail.metric, detail.baseline.p50)}
              {detail.baseline.isAbsoluteFallback ? '（绝对标准）' : ''}
            </p>
            <p className="mt-1 text-meta text-ink-600">
              参考最近 {detail.points.length} 晚 · 有 {detail.sampleNights} 晚数据可用
            </p>
          </section>

          <section className="rounded-card border border-line bg-surface p-4">
            <h2 className="text-sm font-medium text-ink-700">
              个体基线
              <PlaceholderBadge />
            </h2>
            <p className="mt-1 text-meta text-ink-600">
              来源：{detail.baseline.sourceLabel} · 中位 {baselineText(detail.metric, detail.baseline.p50)} · 90 分位{' '}
              {baselineText(detail.metric, detail.baseline.p90)}
            </p>
            {detail.baseline.isAbsoluteFallback ? (
              <p className="mt-2 rounded-card border border-watch-700/40 bg-watch-50 p-2 text-sm text-watch-700">
                个人基线还没建立，还需 {detail.baseline.nightsNeeded} 晚；现在按绝对标准对比。
              </p>
            ) : (
              <p className="mt-2 text-meta text-ink-600">
                参考最近 {detail.baseline.windowNights} 晚；如果医生有设定值，以医生为准。
              </p>
            )}
          </section>

          {detail.termCard ? (
            <section className="rounded-card border border-line bg-surface p-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-medium text-ink-700">
                  术语卡
                  <PlaceholderBadge />
                </h2>
                <span className="text-meta text-ink-600">
                  {detail.termCard.kbId} · {detail.termCard.version}
                </span>
              </div>
              <p className="mt-1 text-sm font-medium text-ink-900">{detail.termCard.title}</p>
              <p className="mt-1 text-sm text-ink-700">{detail.termCard.plain}</p>
              <p className="mt-1 text-meta text-ink-600">来源：{detail.termCard.source}</p>
            </section>
          ) : null}

          <Section title="常见原因">
            {detail.causes.length > 0 ? (
              <ul className="space-y-1">
                {detail.causes.map((cause) => (
                  <li key={cause.kbId} className="rounded-card border border-line p-2 text-sm">
                    <span className="text-meta text-ink-600">{cause.kbId}</span> {cause.title}
                    <p className="text-ink-700">{cause.plain}</p>
                  </li>
                ))}
              </ul>
            ) : null}
            {detail.causesNote ? (
              <p className="mt-1 text-meta text-ink-600">{detail.causesNote}</p>
            ) : null}
            <Link
              href={`/chat?q=${encodeURIComponent(`${detail.label}是什么`)}`}
              className="mt-2 inline-flex min-h-touch items-center rounded-control border border-line-strong px-3 text-sm transition-colors duration-[120ms] active:bg-surface-2"
            >
              在对话里继续问
            </Link>
          </Section>

          <Section title="最近两周记录" desc="数据完整为 ✓，数据偏少为 !">
            <ul className="space-y-1 text-sm">
              {visiblePoints.map((point) => (
                <li key={point.nightDate} className="flex items-center justify-between gap-2">
                  <span className="text-ink-600">{point.nightDate}</span>
                  <span className={point.value === null ? 'text-ink-600' : 'text-ink-900'}>
                    {point.value === null ? '—（暂无数据）' : point.display}
                    {point.quality === 'A' ? ' ✓' : point.quality === 'B' ? ' !' : ''}
                  </span>
                </li>
              ))}
            </ul>
            {orderedPoints.length > 7 ? (
              <button
                type="button"
                aria-expanded={showEarlier}
                onClick={() => setShowEarlier((v) => !v)}
                className="mt-2 inline-flex min-h-touch items-center rounded-control border border-line-strong px-3 text-sm text-ink-700 transition-colors duration-[120ms] active:bg-surface-2"
              >
                {showEarlier ? '收起更早 7 晚' : '显示更早 7 晚'}
              </button>
            ) : null}
            <p className="mt-1 text-meta text-ink-600">
              ✓ 数据完整 · ! 数据偏少 · — 暂无数据（不按 0 计算）
            </p>
          </Section>

          <p className="text-meta text-ink-600">计算方式 {detail.ruleVersion} · 数据来自设备，可能与医院睡眠监测不同。</p>
        </>
      ) : null}

      {/* 报告页固定 SA-2 + SA-3（§5.0）；本页接口不返回上报时间，SA-2 用短版避免编造变量 */}
      <Disclaimer text={disclaimerText('SA-2', { short: true })} />
      <Disclaimer text={disclaimerText('SA-3')} />
    </main>
  )
}

export default function MetricPage() {
  return (
    <Suspense fallback={<main className="p-6 text-sm text-ink-600">加载中…</main>}>
      <MetricInner />
    </Suspense>
  )
}
