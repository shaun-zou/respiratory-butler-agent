'use client'

import { useId, useState } from 'react'
import Link from 'next/link'
import { Disclaimer } from '@/components/Disclaimer'
import { PlaceholderBadge } from '@/components/PlaceholderBadge'
import { disclaimerText } from '@/lib/guard/disclaimers'
import { NIGHT_MISS_LIMIT, type NightView } from '@/lib/scenarios/night-view'

const QUICK = ['漏气', '憋闷', '口干', '面罩压迫']

/**
 * PG-13 夜间应答页（FR-MON-10/12，AA-3，AC-27）。
 * 极简：≤3 句回答 + 两个出口；23:00–06:00 强制，高危跳出极简。
 */
export default function NightPage() {
  const reactId = useId()
  const [sessionId] = useState(() => `s-night-${reactId.replace(/[^a-zA-Z0-9]/g, '')}`)
  const [input, setInput] = useState('')
  const [view, setView] = useState<NightView | null>(null)
  const [misses, setMisses] = useState(0)
  const [preview, setPreview] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [lastQuestion, setLastQuestion] = useState('')

  async function send(text: string, previewNight = preview) {
    if (!text.trim()) return
    setLastQuestion(text)
    setLoading(true)
    setError(null)
    try {
      const res = await fetch('/api/night/answer', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          text,
          sessionId,
          previewNight: previewNight,
          consecutiveMisses: misses,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error('这次没生成好')
      const next = data.view as NightView
      setView(next)
      setMisses(next.circuitBroken ? misses : next.clarify !== null ? misses + 1 : 0)
      setInput('')
    } catch {
      setError('这次没生成好，可以再说一句，或直接转人工。')
    } finally {
      setLoading(false)
    }
  }

  function isCall(text: string): boolean {
    return /120|急救|急诊/.test(text)
  }

  function isHandoff(text: string): boolean {
    return /人工|顾问|转接/.test(text)
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col gap-3 px-4 py-6">
      <header className="flex items-center justify-between">
        <Link href="/" className="text-sm text-slate-500">
          ← 首页
        </Link>
        <h1 className="text-base font-semibold text-slate-900">
          夜间通道
          <PlaceholderBadge />
        </h1>
        <Link href={`/handoff?sessionId=${encodeURIComponent(sessionId)}`} className="text-sm text-slate-500">
          转人工
        </Link>
      </header>

      <p className="text-[12px] text-slate-500">
        夜间只给最简短的回答，不加解释、不推课程；回答末尾固定一句就医提示。
      </p>

      {view ? (
        <p
          className={`rounded border p-2 text-[12px] ${
            view.minimal
              ? 'border-slate-200 bg-slate-50 text-slate-600'
              : 'border-amber-200 bg-amber-50 text-amber-800'
          }`}
        >
          {view.windowLabel}
          {view.preview ? '（仅预览，不改变夜间极简判定）' : ''}
        </p>
      ) : null}

      {!view ? (
        <div className="rounded-lg border border-slate-200 bg-white p-3 text-sm text-slate-600">
          <p>半夜不舒服时，说一句就行，比如「漏气」「憋闷」「口干」。</p>
          <p className="mt-1 text-[12px] text-slate-400">
            连续 {NIGHT_MISS_LIMIT} 次答不上来会直接给「明早联系顾问 / 就医」两个出口。
          </p>
        </div>
      ) : null}

      {error ? (
        <p className="rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">{error}</p>
      ) : null}

      {view ? (
        <section
          className={`rounded-xl border p-4 ${
            view.shortCircuited ? 'border-red-300 bg-red-50' : 'border-slate-200 bg-white'
          }`}
        >
          {view.shortCircuited ? (
            <Disclaimer text={disclaimerText('SA-6')} urgent />
          ) : null}
          <p className="text-base font-medium text-slate-900">{view.conclusion}</p>
          {view.actions.length > 0 ? (
            <ul className="mt-2 space-y-1 text-sm text-slate-700">
              {view.actions.map((action) => (
                <li key={action}>· {action}</li>
              ))}
            </ul>
          ) : null}
          {view.tail ? <p className="mt-2 text-sm text-slate-700">{view.tail}</p> : null}
          {view.clarify ? (
            <p className="mt-2 text-[12px] text-slate-500">夜间只澄清一次。</p>
          ) : null}
          {view.circuitBroken ? (
            <p className="mt-2 text-[12px] text-amber-800">
              连续 {NIGHT_MISS_LIMIT} 次没答上来，今晚不再追问。
            </p>
          ) : null}

          <div className="mt-3 flex flex-wrap gap-2">
            {view.exits.map((exit) =>
              isCall(exit) ? (
                <a
                  key={exit}
                  href="tel:120"
                  className="min-h-[44px] rounded bg-red-600 px-4 text-sm leading-[44px] text-white"
                >
                  {exit}
                </a>
              ) : isHandoff(exit) ? (
                <Link
                  key={exit}
                  href={`/handoff?sessionId=${encodeURIComponent(sessionId)}&topic=urgent_symptom`}
                  className="min-h-[44px] rounded border border-slate-300 px-4 text-sm leading-[44px] text-slate-700"
                >
                  {exit}
                </Link>
              ) : (
                <button
                  key={exit}
                  type="button"
                  onClick={() => void send(exit)}
                  className="min-h-[44px] rounded border border-slate-300 px-4 text-sm text-slate-700"
                >
                  {exit}
                </button>
              ),
            )}
          </div>

          {view.disclaimers.length > 0 && !view.shortCircuited ? (
            <p className="mt-3 whitespace-pre-line text-[12px] text-slate-500">
              {view.disclaimers.map((id) => disclaimerText(id)).join('\n')}
            </p>
          ) : null}
        </section>
      ) : null}

      {view && !view.minimal && !view.preview && !view.shortCircuited ? (
        <button
          type="button"
          onClick={() => {
            setPreview(true)
            void send(lastQuestion, true)
          }}
          className="min-h-[44px] rounded border border-slate-300 px-3 text-sm text-slate-600"
        >
          按夜间极简口径再看一遍
        </button>
      ) : null}

      <div className="mt-1 flex flex-wrap gap-2">
        {QUICK.map((q) => (
          <button
            key={q}
            type="button"
            disabled={loading}
            onClick={() => void send(q)}
            className="min-h-[44px] rounded border border-slate-300 px-3 text-sm disabled:opacity-50"
          >
            {q}
          </button>
        ))}
      </div>

      <form
        className="mt-auto flex gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          void send(input)
        }}
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="说一句就好…"
          className="min-h-[44px] flex-1 rounded-lg border border-slate-300 px-3 text-sm"
        />
        <button
          type="submit"
          disabled={loading}
          className="min-h-[44px] rounded-lg bg-slate-900 px-4 text-sm text-white disabled:opacity-50"
        >
          {loading ? '…' : '发送'}
        </button>
      </form>

      <Disclaimer text={disclaimerText('SA-1')} />
    </main>
  )
}
