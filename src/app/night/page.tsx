'use client'

import { useEffect, useId, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Disclaimer } from '@/components/Disclaimer'
import { StateBlock } from '@/components/cards'
import { PlaceholderBadge } from '@/components/PlaceholderBadge'
import { AppBar } from '@/components/AppBar'
import { NightEntries } from '@/components/NightEntries'
import { disclaimerText } from '@/lib/guard/disclaimers'
import { timeLabel } from '@/lib/ui/clock'
import { SLOW_LOAD_MS, SLOW_LOAD_NOTICE, isTimeoutError } from '@/lib/ui/fetch'
import { isMedicalExit } from '@/lib/chat/medical-advice'
import { NIGHT_MISS_LIMIT, type NightView } from '@/lib/scenarios/night-view'
import { NIGHT_SYMPTOM_CHIPS } from '@/lib/chat/night-exits'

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
  /** 「就医」出口：展开固定 SA-6 提示 + 120/转人工，不当文本发送 */
  const [medicalOpen, setMedicalOpen] = useState(false)
  /** 「夜间可以做什么」页内面板与「重新描述」五类提示 */
  const [panelOpen, setPanelOpen] = useState(false)
  const [rephraseHint, setRephraseHint] = useState<string | null>(null)
  /** 夜间顶栏时间：挂载后取本机时间，避免服务端与客户端水合不一致 */
  const [nowLabel, setNowLabel] = useState<string | null>(null)
  const router = useRouter()
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    setNowLabel(timeLabel(new Date()))
  }, [])

  // 整页夜间底色：body 同步换深，滚动到边界也不露白（与对话/转人工夜间一致）
  useEffect(() => {
    document.body.classList.add('night-backdrop')
    return () => document.body.classList.remove('night-backdrop')
  }, [])

  async function send(text: string, previewNight = preview) {
    if (!text.trim()) return
    setLastQuestion(text)
    setRephraseHint(null)
    setLoading(true)
    setError(null)
    // 慢网兜底：12s 未返回即中止，给「重新描述 / 转人工」出口
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), SLOW_LOAD_MS)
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
        signal: controller.signal,
      })
      const data = await res.json()
      if (!res.ok) throw new Error('这次没生成好')
      const next = data.view as NightView
      setView(next)
      setMisses(next.circuitBroken ? misses : next.clarify !== null ? misses + 1 : 0)
      setInput('')
    } catch (e) {
      setError(
        isTimeoutError(e) ? SLOW_LOAD_NOTICE : '这次没生成好，可以再说一句，或直接转人工。',
      )
    } finally {
      clearTimeout(timer)
      setLoading(false)
    }
  }

  function isCall(text: string): boolean {
    return /120|急救|急诊/.test(text)
  }

  /** 「就医」出口改为展示固定就医提示，不拨号也不当聊天文本 */
  function isMedical(text: string): boolean {
    return isMedicalExit(text)
  }

  function isHandoff(text: string): boolean {
    return /人工|顾问|转接/.test(text)
  }

  /**
   * 「重新描述」绑定为重述动作（Q2）：聚焦输入框并回填上一问，
   * 由用户修改后重发；不把按钮字面当作用户提问发送。
   */
  function rephrase() {
    if (lastQuestion) setInput(lastQuestion)
    // 定稿五类现象词提示，不重复原问题、不直接重发
    setRephraseHint(
      '没关系，重新描述就行：是漏气、憋闷、口干、面罩不舒服，还是机器响/连不上？也可以直接转人工。',
    )
    requestAnimationFrame(() => inputRef.current?.focus())
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-3 bg-night-bg px-4 py-6 text-night-text">
      {/* 夜间顶栏：night 变体只显示「夜间 + 时间」，不再给会被守卫 302 的「返回首页」 */}
      <AppBar title="夜间通道" night timeLabel={nowLabel ?? undefined} />

      <p className="text-meta text-night-muted">
        夜间只做简短回答，不展开解释、不推课程；回答末尾固定一句就医提示。
      </p>

      <div className="flex justify-end">
        <NightEntries
          open={panelOpen}
          panelId="night-entries-page"
          onToggle={() => setPanelOpen((v) => !v)}
          onSelect={(id) => {
            setPanelOpen(false)
            if (id === 'handoff') {
              router.push(`/handoff?sessionId=${encodeURIComponent(sessionId)}&topic=night`)
              return
            }
            requestAnimationFrame(() => inputRef.current?.focus())
          }}
        />
      </div>

      {view ? (
        <p
          className={`rounded-card border p-2 text-meta ${
            view.minimal
              ? 'border-night-line bg-night-surface text-night-muted'
              : 'border-watch-700/40 bg-watch-50 text-watch-700'
          }`}
        >
          {view.windowLabel}
          {view.preview ? '（仅预览，不改变夜间极简判定）' : ''}
        </p>
      ) : null}

      {!view ? (
        <div className="rounded-card border border-night-line bg-night-surface p-3 text-sm text-night-muted">
          <p>半夜不舒服时，说一句就行，比如「漏气」「憋闷」「口干」。</p>
          <p className="mt-1 text-meta text-night-muted">
            连续 {NIGHT_MISS_LIMIT} 次答不上来会直接给「明早联系人工 / 就医」两个出口。
          </p>
        </div>
      ) : null}

      {error ? (
        /* 夜间错误态用夜间 token，不能再落一块浅色 watch 卡片 */
        <div className="night-theme">
          <StateBlock
            kind="night"
            text={error}
            action={{ label: '重新描述', onClick: rephrase }}
            secondaryAction={{ label: '转人工', href: `/handoff?sessionId=${encodeURIComponent(sessionId)}` }}
          />
        </div>
      ) : null}

      {view ? (
        <section
          className={`rounded-card border p-4 ${
            view.shortCircuited ? 'border-action-700/50 bg-action-50' : 'border-night-line bg-night-surface'
          }`}
        >
          {view.shortCircuited ? (
            <Disclaimer text={disclaimerText('SA-6')} urgent />
          ) : null}
          <p className={`text-base font-medium ${view.shortCircuited ? 'text-ink-900' : 'text-night-text'}`}>
            {view.conclusion}
          </p>
          {view.actions.length > 0 ? (
            <ul className="mt-2 space-y-1 text-sm text-night-muted">
              {view.actions.map((action) => (
                <li key={action}>· {action}</li>
              ))}
            </ul>
          ) : null}
          {view.tail ? <p className="mt-2 text-sm text-night-muted">{view.tail}</p> : null}
          {view.clarify ? (
            <p className="mt-2 text-meta text-night-muted">夜间只澄清一次。</p>
          ) : null}
          {view.circuitBroken ? (
            <p className="mt-2 text-meta text-night-text">
              连续 {NIGHT_MISS_LIMIT} 次没答上来，今晚不再追问。
            </p>
          ) : null}

          <div className="mt-3 flex flex-wrap gap-2">
            {view.exits.map((exit) =>
              isMedical(exit) ? (
                <button
                  key={exit}
                  type="button"
                  aria-expanded={medicalOpen}
                  aria-controls="night-medical-panel"
                  onClick={() => setMedicalOpen((v) => !v)}
                  className="min-h-touch rounded-control border border-action-700 bg-action-50 px-4 text-sm text-action-700 transition-colors duration-[120ms] active:bg-action-700/10"
                >
                  {exit}
                </button>
              ) : isCall(exit) ? (
                <a
                  key={exit}
                  href="tel:120"
                  className="inline-flex min-h-touch items-center rounded-control bg-action-700 px-4 text-sm text-white transition-colors duration-[120ms] active:opacity-80"
                >
                  {exit}
                </a>
              ) : isHandoff(exit) ? (
                <Link
                  key={exit}
                  href={`/handoff?sessionId=${encodeURIComponent(sessionId)}&topic=urgent_symptom`}
                  className="inline-flex min-h-touch items-center rounded-control border border-night-line bg-night-surface px-4 text-sm text-night-text transition-colors duration-[120ms] active:bg-night-line"
                >
                  {exit}
                </Link>
              ) : (
                <button
                  key={exit}
                  type="button"
                  onClick={rephrase}
                  className="min-h-touch rounded-control border border-night-line bg-night-surface px-4 text-sm text-night-text transition-colors duration-[120ms] active:bg-night-line"
                >
                  {exit}
                </button>
              ),
            )}
          </div>

          {medicalOpen ? (
            <div id="night-medical-panel" className="mt-2 rounded-card border border-action-700/50 bg-action-50 p-3">
              <Disclaimer text={disclaimerText('SA-6')} urgent />
              <div className="mt-2 flex flex-wrap gap-2">
                <a
                  href="tel:120"
                  className="inline-flex min-h-touch items-center rounded-control bg-action-700 px-4 text-sm text-white transition-colors duration-[120ms] active:opacity-80"
                >
                  拨打 120
                </a>
                <Link
                  href={`/handoff?sessionId=${encodeURIComponent(sessionId)}&topic=urgent_symptom`}
                  className="inline-flex min-h-touch items-center rounded-control border border-line-strong px-4 text-sm text-ink-700 transition-colors duration-[120ms] active:bg-surface-2"
                >
                  转人工
                </Link>
              </div>
            </div>
          ) : null}

          {view.disclaimers.length > 0 && !view.shortCircuited ? (
            <p className="mt-3 whitespace-pre-line text-meta text-night-muted">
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
          className="min-h-touch rounded-control border border-night-line bg-night-surface px-3 text-sm text-night-text transition-colors duration-[120ms] active:bg-night-line"
        >
          按夜间简短模式再看一遍
        </button>
      ) : null}

      <div className="mt-1 flex flex-wrap gap-2">
        {NIGHT_SYMPTOM_CHIPS.map((q) => (
          <button
            key={q}
            type="button"
            disabled={loading}
            onClick={() => void send(q)}
            className="min-h-touch rounded-control border border-night-line bg-night-surface px-3 text-sm text-night-text disabled:opacity-50 transition-colors duration-[120ms] active:bg-night-line"
          >
            {q}
          </button>
        ))}
      </div>

      {rephraseHint ? (
        <p className="text-meta text-night-muted">
          {rephraseHint}
          <PlaceholderBadge />
        </p>
      ) : null}

      <form
        className="mt-auto flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          void send(input)
        }}
      >
        <input
          ref={inputRef}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="说一句就好…"
          className="min-h-input min-w-0 flex-1 rounded-control border border-night-line bg-night-surface px-3 text-sm text-night-text placeholder:text-night-muted"
        />
        <button
          type="submit"
          disabled={loading}
          className="min-h-input shrink-0 rounded-control bg-brand-700 px-4 text-sm text-white disabled:opacity-50 transition-colors duration-[120ms] active:bg-brand-800"
        >
          {loading ? '…' : '发送'}
        </button>
      </form>

      {/* 明确出口：夜间页没有返回，页尾固定「回到对话」，避免看似可回实际 302 */}
      <Link
        href="/chat?night=1"
        className="inline-flex min-h-touch min-w-touch items-center justify-center self-start rounded-control border border-night-line bg-night-surface px-4 text-sm text-night-text transition-colors duration-[120ms] active:bg-night-line"
      >
        回到对话 ›
      </Link>

      <Disclaimer tone="night" text={disclaimerText('SA-1')} />
    </main>
  )
}
