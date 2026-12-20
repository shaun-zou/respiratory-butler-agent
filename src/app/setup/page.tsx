'use client'

import { useCallback, useEffect, useId, useState } from 'react'
import Link from 'next/link'
import { Disclaimer } from '@/components/Disclaimer'
import { PlaceholderBadge } from '@/components/PlaceholderBadge'
import { StateBlock } from '@/components/cards'
import { disclaimerText } from '@/lib/guard/disclaimers'
import type { PairingAttempt, PairingStepId, SelfCheck } from '@/lib/scenarios/aa1-pairing'
import type { PairingView } from '@/lib/setup/pairing-view'

interface PairingResponse {
  view: PairingView
  handoff: { id: string; merged: boolean; notice: string } | null
}

const SELF_CHECK_ITEMS: Array<{ key: keyof SelfCheck; label: string }> = [
  { key: 'mask', label: '面罩已接好' },
  { key: 'tube', label: '管路已接好' },
  { key: 'power', label: '设备已通电' },
  { key: 'filter', label: '滤棉已装好' },
]

/**
 * PG-07 开箱配对与自检（FR-PREP-01/02，AA-1，AC-07）。
 * 配对三步 + 自检结论 + 「卡住了」转人工；失败 3 次给自查与人工。
 */
export default function SetupPage() {
  const reactId = useId()
  const [sessionId] = useState(() => `s-setup-${reactId.replace(/[^a-zA-Z0-9]/g, '')}`)
  const [view, setView] = useState<PairingView | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [handoff, setHandoff] = useState<PairingResponse['handoff']>(null)
  const [attempts, setAttempts] = useState<PairingAttempt[]>([])
  const [selfCheck, setSelfCheck] = useState<Partial<SelfCheck>>({})
  const [stuck, setStuck] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch('/api/setup/pairing')
      const data = await res.json()
      if (!res.ok) throw new Error('加载失败')
      setView(data.view as PairingView)
    } catch {
      setError('这次没加载出来，可以稍后再试。')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function submit(over: {
    attempts?: PairingAttempt[]
    selfCheck?: Partial<SelfCheck>
    offline?: boolean
    stuck?: boolean
  }) {
    setSubmitting(true)
    setError(null)
    setNotice(null)
    try {
      const res = await fetch('/api/setup/pairing', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          attempts: over.attempts ?? attempts,
          selfCheck: over.selfCheck ?? selfCheck,
          offline: over.offline,
          stuck: over.stuck,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error('提交失败')
      setView(data.view as PairingView)
      setHandoff(data.handoff as PairingResponse['handoff'])
      if (data.handoff) setNotice((data.handoff as PairingResponse['handoff'])!.notice)
    } catch {
      setError('这次没提交成功，可以再点一次。')
    } finally {
      setSubmitting(false)
    }
  }

  function done(step: PairingStepId) {
    const next = [...attempts, { step, ok: true }]
    setAttempts(next)
    setStuck(false)
    void submit({ attempts: next, stuck: false })
  }

  function failed(step: PairingStepId) {
    const next = [...attempts, { step, ok: false }]
    setAttempts(next)
    setStuck(false)
    void submit({ attempts: next, stuck: false })
  }

  function gotStuck() {
    if (!view?.currentStep) return
    setStuck(true)
    void submit({ stuck: true })
  }

  function offline() {
    void submit({ offline: true })
  }

  function retryFromTroubleshoot() {
    setStuck(false)
    void submit({ stuck: false, offline: false })
  }

  function toggleSelf(key: keyof SelfCheck) {
    const next = { ...selfCheck, [key]: !selfCheck[key] }
    setSelfCheck(next)
    void submit({ selfCheck: next })
  }

  const currentStepId = view?.currentStep?.id ?? null

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-4 px-4 py-6">
      <header className="flex items-center justify-between">
        <Link href="/" className="inline-flex min-h-touch min-w-touch items-center justify-center text-sm text-ink-600 transition-colors duration-[120ms] active:bg-surface-2">
          ← 首页
        </Link>
        <h1 className="text-base font-semibold text-ink-900">
          配对与自检
          <PlaceholderBadge />
        </h1>
        <Link href="/handoff" className="inline-flex min-h-touch min-w-touch items-center justify-center text-sm text-ink-600 transition-colors duration-[120ms] active:bg-surface-2">
          转人工
        </Link>
      </header>

      {error ? (
        <StateBlock kind="degraded" text={error} action="重试" onAction={() => void load()} />
      ) : null}
      {loading && !view ? (
        <div className="space-y-3" aria-busy="true">
          <div className="h-16 animate-pulse rounded-card bg-surface-2" />
          <div className="h-24 animate-pulse rounded-card bg-surface-2" />
        </div>
      ) : null}

      {view && !view.bound && view.stage === 'guide' ? (
        <StateBlock
          kind="empty"
          text="还没有绑定设备。先按三步把设备接好，今晚就能用上。"
          action="开始配对"
          onAction={() => void submit({})}
        />
      ) : null}

      {view ? (
        <>
          <section className="rounded-card border border-line bg-surface p-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-medium text-ink-700">配对三步</h2>
              {view.failures > 0 ? (
                <span className="text-meta text-watch-700">失败 {view.failures} 次</span>
              ) : null}
            </div>
            <ol className="mt-2 space-y-2">
              {view.steps.map((step, index) => {
                const active = currentStepId === step.id
                const finished = !active && (view.stage === 'ready' || view.stage === 'self_check')
                return (
                  <li
                    key={step.id}
                    className={`rounded-card border p-3 ${
                      active ? 'border-brand-700 bg-canvas' : 'border-line'
                    }`}
                  >
                    <p className="text-sm font-medium text-ink-900">
                      {index + 1}. {step.title}
                      {finished ? <span className="ml-2 text-meta text-good-700">✓ 已完成</span> : null}
                    </p>
                    <p className="mt-1 text-sm text-ink-600">{step.instruction}</p>
                    {active ? (
                      <div className="mt-2 flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => done(step.id)}
                          className="min-h-touch rounded-control bg-brand-700 px-3 text-sm text-white disabled:opacity-50 transition-colors duration-[120ms] active:bg-brand-800"
                        >
                          这一步做完了
                        </button>
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => failed(step.id)}
                          className="min-h-touch rounded-control border border-line-strong px-3 text-sm disabled:opacity-50 transition-colors duration-[120ms] active:bg-surface-2"
                        >
                          没成功
                        </button>
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={gotStuck}
                          className="min-h-touch rounded-control border border-watch-700/50 px-3 text-sm text-watch-700 disabled:opacity-50 transition-colors duration-[120ms] active:bg-watch-700/10"
                        >
                          卡住了
                        </button>
                      </div>
                    ) : null}
                  </li>
                )
              })}
            </ol>
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={submitting}
                onClick={offline}
                className="min-h-touch rounded-control border border-line-strong px-3 text-sm disabled:opacity-50 transition-colors duration-[120ms] active:bg-surface-2"
              >
                没有网络，先离线引导
              </button>
              {view.stage === 'troubleshoot' || stuck ? (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={retryFromTroubleshoot}
                  className="min-h-touch rounded-control border border-line-strong px-3 text-sm disabled:opacity-50 transition-colors duration-[120ms] active:bg-surface-2"
                >
                  先自己再试一次
                </button>
              ) : null}
            </div>
          </section>

          {view.stage === 'self_check' || (view.stage === 'ready' && view.checklist.length === 0) ? (
            <section className="rounded-card border border-line bg-surface p-4">
              <h2 className="text-sm font-medium text-ink-700">设备自检（逐项确认）</h2>
              <ul className="mt-2 space-y-1">
                {SELF_CHECK_ITEMS.map((item) => (
                  <li key={item.key}>
                    <label className="flex min-h-touch items-center gap-2 text-sm text-ink-700">
                      <input
                        type="checkbox"
                        checked={selfCheck[item.key] === true}
                        onChange={() => toggleSelf(item.key)}
                        className="h-5 w-5"
                      />
                      {item.label}
                    </label>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <section
            className={`rounded-card border p-4 ${
              view.stage === 'handoff'
                ? 'border-watch-700/50 bg-watch-50'
                : 'border-line bg-surface'
            }`}
          >
            <p className="text-sm font-medium text-ink-900">{view.conclusion}</p>
            {view.advice.length > 0 ? (
              <ul className="mt-2 space-y-1 text-sm text-ink-700">
                {view.advice.map((item) => (
                  <li key={item}>· {item}</li>
                ))}
              </ul>
            ) : null}
            {view.checklist.length > 0 ? (
              <div className="mt-2">
                <p className="text-meta text-ink-600">自查清单</p>
                <ul className="mt-1 space-y-1 text-sm text-ink-700">
                  {view.checklist.map((item) => (
                    <li key={item}>· {item}</li>
                  ))}
                </ul>
              </div>
            ) : null}
            {view.stage === 'ready' ? (
              <dl className="mt-3 space-y-1 text-meta text-ink-600">
                {view.deviceFacts.map((fact) => (
                  <div key={fact.label} className="flex justify-between gap-2">
                    <dt>{fact.label}</dt>
                    <dd className="text-right">{fact.value}</dd>
                  </div>
                ))}
                {view.deviceNotReported.length > 0 ? (
                  <p className="text-watch-700">
                    这些设备数据还没上传：{view.deviceNotReported.join('、')}，请目视确认。
                  </p>
                ) : null}
              </dl>
            ) : null}
            {handoff ? (
              <Link
                href={`/handoff?sessionId=${encodeURIComponent(sessionId)}&ticket=${encodeURIComponent(handoff.id)}`}
                className="mt-3 inline-flex min-h-touch items-center rounded-control bg-brand-700 px-4 text-sm text-white transition-colors duration-[120ms] active:bg-brand-800"
              >
                查看并确认转人工
              </Link>
            ) : null}
            {notice ? <p className="mt-2 text-meta text-watch-700">{notice}</p> : null}
          </section>

          {view.stage === 'ready' ? (
            <div className="flex gap-2">
              <Link
                href="/prewear"
                className="inline-flex min-h-touch flex-1 items-center justify-center rounded-control border border-line-strong px-3 text-center text-sm transition-colors duration-[120ms] active:bg-surface-2"
              >
                今晚佩戴前看卡点
              </Link>
              <Link
                href="/"
                className="inline-flex min-h-touch flex-1 items-center justify-center rounded-control border border-line-strong px-3 text-center text-sm transition-colors duration-[120ms] active:bg-surface-2"
              >
                回首页
              </Link>
            </div>
          ) : null}
        </>
      ) : null}

      <p className="text-meta text-ink-600">
        配对失败 3 次后会给自查清单，并生成人工服务单草稿；提交前需要你确认。
      </p>
      <Disclaimer text={disclaimerText('SA-1')} />
    </main>
  )
}
