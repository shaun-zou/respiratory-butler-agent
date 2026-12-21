'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { AppBar, AppBarAction } from '@/components/AppBar'
import { Disclaimer } from '@/components/Disclaimer'
import { PlaceholderBadge } from '@/components/PlaceholderBadge'
import { Spo2LinkCard } from '@/components/Spo2LinkCard'
import { Section, StateBlock } from '@/components/cards'
import { disclaimerText } from '@/lib/guard/disclaimers'
import { buildMorningView, type MorningView } from '@/lib/reports/morning-view'
import type { MorningReportPayload } from '@/lib/reports/morning'
import { buildSpo2LinkCard } from '@/lib/reports/spo2-link-view'
import type { TraceBundle } from '@/lib/kb/evidence'
import { fetchJson, isSlowLoad } from '@/lib/ui/fetch'
import {
  baselineLabel,
  compactMetricValue,
  fetchBaselines,
  METRIC_UNIT_LABEL,
  type BaselineMap,
} from '@/lib/reports/baseline-client'

/**
 * PG-02 晨间摘要详情（FR-RPT-01/02/07/08/11，AA-4，AC-09）。
 * 3 核心指标 + 1 句结论 + 1 条当日建议 + 一键追问；B 级标样本晚数，C/D 不出结论。
 */
export default function MorningPage() {
  const [payload, setPayload] = useState<MorningReportPayload | null>(null)
  const [empty, setEmpty] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** PG-25：溯源不齐全时本条结论不展示 */
  const [trace, setTrace] = useState<TraceBundle | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  /** 三指标基线对照：只读既有指标接口，失败时隐藏对照行 */
  const [baselines, setBaselines] = useState<BaselineMap>({})

  useEffect(() => {
    fetch('/api/reports/trace?scope=morning')
      .then((r) => r.json())
      .then((d: TraceBundle) => setTrace(d))
      .catch(() => setTrace(null))
  }, [])

  const load = useCallback(async () => {
    setError(null)
    setEmpty(false)
    setPayload(null)
    try {
      const data = await fetchJson<MorningReportPayload & { empty?: boolean }>('/api/reports/morning')
      if (data.empty) {
        setEmpty(true)
        return
      }
      setPayload(data)
    } catch (e) {
      setError(
        isSlowLoad(e) ? '网络有点慢，已停止等待。可以重试，或先回首页。' : '这次没加载出来，可以稍后再试。',
      )
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load, reloadKey])

  // 报表出来后补三指标基线对照；失败只隐藏对照行（不改接口、不重算指标）
  useEffect(() => {
    if (!payload) return
    let alive = true
    void fetchBaselines().then((map) => {
      if (alive) setBaselines(map)
    })
    return () => {
      alive = false
    }
  }, [payload])

  const view: MorningView | null = payload ? buildMorningView(payload) : null
  // FE-02：只认接口给出的 placement（slot=morning_top）；夜间只落库、未达阈值与五类缺失都不出卡
  const spo2Card = payload ? buildSpo2LinkCard(payload.spo2Link) : null

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-4 px-4 py-6">
      <AppBar
        title="晨间摘要"
        badge={<PlaceholderBadge />}
        backHref="/"
        backLabel="首页"
        right={
          <AppBarAction href="/reports" label="完整报告">
            完整报告
          </AppBarAction>
        }
      />

      {error ? (
        <StateBlock
          kind="degraded"
          text={error}
          action={{ label: '重试', onClick: () => setReloadKey((k) => k + 1) }}
          secondaryAction={{ label: '回首页', href: '/' }}
        />
      ) : null}

      {!payload && !error && !empty ? (
        <div className="space-y-3" aria-busy="true">
          <div className="h-24 animate-pulse rounded-card bg-surface-2" />
          <div className="h-16 animate-pulse rounded-card bg-surface-2" />
        </div>
      ) : null}

      {empty ? (
        <StateBlock
          kind="empty"
          text="昨夜还没有可用数据，先去看看设备或记录今晚的佩戴。"
          action="检查设备连接"
          onAction={() => {
            window.location.href = '/setup'
          }}
        />
      ) : null}

      {/* FE-02：血氧联动置顶卡。排在「指标 / 结论 / 建议」主线之前，但只有 1 句事实 + 唯一转人工出口 */}
      {spo2Card ? <Spo2LinkCard view={spo2Card} /> : null}

      {view ? (
        <>
          <section className="rounded-card border border-line bg-surface p-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-medium text-ink-700">
                昨夜 · {payload?.nightDate}
              </h2>
              {view.sampleNote ? (
                <span className="text-meta text-ink-600">{view.sampleNote}</span>
              ) : null}
            </div>

            <div className="mt-3 grid grid-cols-[repeat(auto-fit,minmax(6rem,1fr))] gap-2">
              {view.metrics.map((metric) => {
                const baseline = baselineLabel(metric.key, baselines[metric.key])
                return (
                  <Link
                    key={metric.label}
                    href={`/reports/metric?m=${metric.key}`}
                    className="flex min-h-touch flex-col justify-center transition-colors duration-[120ms] active:bg-surface-2"
                  >
                    <p
                      className={`text-display font-semibold leading-tight ${
                        metric.available ? 'text-ink-900' : 'text-ink-600'
                      }`}
                    >
                      {compactMetricValue(metric.key, metric.value)}
                    </p>
                    {/* 指标名与单位分两行，三列高度一致（方案 §4.2） */}
                    <p className="text-meta text-ink-600">{metric.label} ›</p>
                    <p className="text-meta text-ink-600">{METRIC_UNIT_LABEL[metric.key]}</p>
                    {baseline ? <p className="text-meta text-ink-600">{baseline}</p> : null}
                  </Link>
                )
              })}
            </div>

            {view.conclusion && (trace === null || trace.conclusionAllowed) ? (
              <div className="mt-3">
                <p className="text-sm font-medium text-ink-900">{view.conclusion}</p>
                {/* 依据入口紧跟结论，拇指自然区可达（方案 §4.2） */}
                <Link
                  href="/reports/trace?scope=morning"
                  className="mt-1 inline-flex min-h-touch items-center text-meta text-ink-600 underline transition-colors duration-[120ms] active:bg-surface-2"
                >
                  这条结论的依据{trace ? ` · ${trace.refs.length} 条可引用` : ''} ›
                </Link>
              </div>
            ) : null}
            {view.conclusion && trace !== null && !trace.conclusionAllowed ? (
              <p className="mt-3 rounded-card border border-watch-700/40 bg-watch-50 p-2 text-sm text-watch-700">
                依据不完整，这条结论先不展示。
                <Link href="/reports/trace?scope=morning" className="ml-1 inline-flex min-h-touch items-center underline transition-colors duration-[120ms] active:bg-surface-2">
                  查看依据
                </Link>
              </p>
            ) : null}
            {view.conclusionNote ? (
              <p className="mt-3 rounded-card border border-watch-700/40 bg-watch-50 p-2 text-sm text-watch-700">
                {view.conclusionNote}
              </p>
            ) : null}

            {view.kind === 'empty' ? (
              <ul className="mt-3 space-y-1 text-sm text-ink-700">
                {view.lines.slice(1).map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            ) : null}

            {view.advice && view.kind !== 'empty' ? (
              <p className="mt-2 text-sm text-ink-700">今日建议：{view.advice}</p>
            ) : null}

            {view.action ? (
              <Link
                href={view.action.href}
                className="mt-3 inline-flex min-h-touch items-center rounded-control bg-brand-700 px-4 text-sm text-white transition-colors duration-[120ms] active:bg-brand-800"
              >
                {view.action.label}
              </Link>
            ) : null}
          </section>

          {view.followUps.length > 0 && view.kind !== 'empty' ? (
            <Section title="继续问">
              <div className="flex flex-wrap gap-2">
                {view.followUps.map((item) => (
                  <Link
                    key={item.label}
                    href={item.href}
                    className="min-h-touch rounded-control border border-line-strong px-3 py-2 text-sm transition-colors duration-[120ms] active:bg-surface-2"
                  >
                    {item.label}
                  </Link>
                ))}
              </div>
              <p className="mt-1 text-meta text-ink-600">
                追问沿用当前报告上下文，不需要重新描述背景。
              </p>
            </Section>
          ) : null}

          <Section title="数据说明" desc="数据范围、更新时间和计算方式">
            <p className="text-meta text-ink-600">
              数据范围 {payload?.window} · 有 {payload?.sampleNights ?? 0} 个夜晚可用
            </p>
            <p className="text-meta text-ink-600">
              最近更新 {payload?.lastUpdate ?? '未上报'} · 计算方式 {view.ruleVersion}
            </p>
            <p className="text-meta text-ink-600">{payload?.trace.caliberNote}</p>
          </Section>

          <div className="flex gap-2">
            <Link
              href="/reports"
              className="inline-flex min-h-touch flex-1 items-center justify-center rounded-control border border-line-strong px-3 text-center text-sm text-ink-700 transition-colors duration-[120ms] active:bg-surface-2"
            >
              查看完整报告
            </Link>
            <Link
              href="/chat?q=昨晚漏气为什么高"
              className="inline-flex min-h-touch flex-1 items-center justify-center rounded-control border border-line-strong px-3 text-center text-sm text-ink-700 transition-colors duration-[120ms] active:bg-surface-2"
            >
              继续追问
            </Link>
          </div>
        </>
      ) : null}

      {/* 报告页固定 SA-2 + SA-3，SA-3 永远最后一段（§5.0/§5.2.1） */}
      {payload ? (
        <Disclaimer
          text={disclaimerText('SA-2', {
            window: payload.window,
            nights: payload.sampleNights,
            last_update: payload.lastUpdate ?? undefined,
          })}
        />
      ) : null}
      <Disclaimer text={disclaimerText('SA-3')} />
    </main>
  )
}
