'use client'

import { useEffect, useState } from 'react'
import { AppBar } from '@/components/AppBar'
import { StateBlock } from '@/components/cards'

interface ReadinessPayload {
  source: string
  confirmed: boolean
  targets: { availability: number; dqA: number; cutoffHour: number }
  acceptance: {
    nights: number
    availableByCutoff: number
    availabilityRate: number
    dqACount: number
    dqAShare: number
    meets: boolean
  }
  fixtures: Array<{
    kind: string
    label: string
    expectedQuality: string
    actualQuality: string
    segments: number
    note: string
    hasReplacement: boolean
  }>
  matrix: Array<{ model: string; label: string; leak: boolean; spo2: boolean; position: boolean; pressure: boolean }>
  assumptions: string[]
}

function pct(v: number): string {
  return `${(v * 100).toFixed(1)}%`
}

/** DR-01~08 最小闭环状态页：验收集、六类异常夹具、模拟能力矩阵 */
export default function DataStatusPage() {
  const [data, setData] = useState<ReadinessPayload | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    fetch('/api/telemetry/readiness')
      .then(async (res) => {
        const body = await res.json()
        if (!res.ok) throw new Error('加载失败')
        setData(body as ReadinessPayload)
      })
      .catch(() => setError('这次没加载出来，可以稍后再试。'))
  }, [])

  return (
    <>
      <div className="no-print">
        <AppBar title="数据接入" backHref="/" backLabel="首页" />
      </div>
      <main className="mx-auto flex w-full max-w-md min-w-0 flex-col gap-4 px-4 py-6">
        <p className="break-words text-meta text-ink-600">
          模拟能力矩阵（待产品确认）· 真实机型接入时替换矩阵，不改变取数口径
        </p>

        {error ? <StateBlock kind="degraded" text={error} /> : null}
        {!data && !error ? (
          <div className="space-y-2" aria-busy="true">
            <div className="h-24 animate-pulse rounded-card bg-surface-2" />
            <div className="h-40 animate-pulse rounded-card bg-surface-2" />
          </div>
        ) : null}

        {data ? (
          <>
            <section className="rounded-card border border-line bg-surface p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-ink-900">昨夜数据可得率</h2>
                <span
                  className={`rounded-full px-2 py-1 text-meta ${
                    data.acceptance.meets ? 'bg-good-50 text-good-700' : 'bg-surface-2 text-ink-600'
                  }`}
                >
                  {data.acceptance.meets ? '达标' : '未达标'}
                </span>
              </div>
              <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
                <div>
                  <dt className="text-meta text-ink-600">07:00 前可得</dt>
                  <dd className="tabular-nums text-ink-900">
                    {pct(data.acceptance.availabilityRate)}
                    <span className="ml-1 text-meta text-ink-600">
                      ({data.acceptance.availableByCutoff}/{data.acceptance.nights})
                    </span>
                  </dd>
                </div>
                <div>
                  <dt className="text-meta text-ink-600">DQ-A 占比</dt>
                  <dd className="tabular-nums text-ink-900">
                    {pct(data.acceptance.dqAShare)}
                    <span className="ml-1 text-meta text-ink-600">
                      ({data.acceptance.dqACount}/{data.acceptance.nights})
                    </span>
                  </dd>
                </div>
              </dl>
              <p className="mt-2 break-words text-meta text-ink-600">
                门槛：可得率 ≥{pct(data.targets.availability)}，DQ-A ≥{pct(data.targets.dqA)}；验收集为同一治疗夜 100 台模拟设备。
              </p>
            </section>

            <section className="rounded-card border border-line bg-surface p-4">
              <h2 className="text-sm font-semibold text-ink-900">六类异常夹具</h2>
              <ul className="mt-2 space-y-2">
                {data.fixtures.map((f) => (
                  <li key={f.kind} className="border-b border-line pb-2 last:border-0 last:pb-0">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="break-words text-sm text-ink-800">{f.label}</span>
                      <span className="rounded-full bg-surface-2 px-2 py-1 text-meta text-ink-700">
                        DQ {f.actualQuality}
                        {f.actualQuality !== f.expectedQuality ? `（期望 ${f.expectedQuality}）` : ''}
                      </span>
                    </div>
                    <p className="mt-1 break-words text-meta text-ink-600">
                      {f.note}
                      {f.hasReplacement ? ' · 含补传版本' : ''}
                    </p>
                  </li>
                ))}
              </ul>
            </section>

            <section className="rounded-card border border-line bg-surface p-4">
              <h2 className="text-sm font-semibold text-ink-900">模拟机型能力矩阵</h2>
              <div className="mt-2 overflow-x-auto">
                <table className="w-full min-w-[320px] border-collapse text-left text-meta">
                  <thead>
                    <tr className="text-ink-600">
                      <th className="py-1 pr-2 font-normal">机型</th>
                      <th className="py-1 pr-2 font-normal">漏气</th>
                      <th className="py-1 pr-2 font-normal">血氧</th>
                      <th className="py-1 pr-2 font-normal">体位</th>
                      <th className="py-1 font-normal">压力</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.matrix.map((m) => (
                      <tr key={m.model} className="border-t border-line">
                        <td className="py-2 pr-2 text-ink-800">
                          {m.model}
                          <span className="block text-ink-600">{m.label}</span>
                        </td>
                        {[m.leak, m.spo2, m.position, m.pressure].map((ok, i) => (
                          <td key={i} className={`py-2 pr-2 ${ok ? 'text-ink-700' : 'text-ink-600'}`}>
                            {ok ? '支持' : 'unsupported'}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="mt-2 break-words text-meta text-ink-600">
                不支持的字段只写 unsupported，页面不展示 0，也不推测数值。
              </p>
            </section>

            <section className="rounded-card border border-line bg-canvas p-4">
              <h2 className="text-sm font-semibold text-ink-900">待产品确认的假设</h2>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-meta text-ink-600">
                {data.assumptions.map((a) => (
                  <li key={a} className="break-words">
                    {a}
                  </li>
                ))}
              </ul>
            </section>
          </>
        ) : null}
      </main>
    </>
  )
}
