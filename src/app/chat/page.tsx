'use client'

import { Suspense, useEffect, useId, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { Disclaimer } from '@/components/Disclaimer'
import { DisclaimerOverlay } from '@/components/DisclaimerOverlay'
import { PlaceholderBadge } from '@/components/PlaceholderBadge'
import { AppBar, AppBarAction } from '@/components/AppBar'
import { StateBlock } from '@/components/cards'
import { disclaimerText } from '@/lib/guard/disclaimers'
import { refusalTrace } from '@/lib/guard/trace'
import { timeLabel } from '@/lib/ui/clock'
import { SLOW_LOAD_MS, SLOW_LOAD_NOTICE, isTimeoutError } from '@/lib/ui/fetch'
import { createAutoSendGate, shouldAutoSend } from '@/lib/chat/auto-send'
import { APPLY_ADVICE_EXIT } from '@/lib/chat/apply-advice'
import { NightEntries } from '@/components/NightEntries'
import { latestAssistantIndex } from '@/lib/chat/latest-turn'
import { NIGHT_SYMPTOM_CHIPS, filterNightExits } from '@/lib/chat/night-exits'
import {
  PB3_COHORT,
  PB3_PROMPT,
  PB3_QUICK_ASK_LABEL,
  PB3_TOPICS,
  isConcreteQuestion,
  resolveExitAction,
  shouldShowSelfCheckNote,
} from '@/lib/chat/pb3'
import { useCohortBootstrap } from '@/components/CohortBootstrap'
import { readChoiceCookie, resolveCohortFallback } from '@/lib/setup/first-run'
import type { Cohort } from '@/lib/tracking/events'

interface HandoffView {
  id: string
  status: string
  topic: string
  priority: string
  merged: boolean
  notice: string
}

interface ChatTurn {
  role: 'user' | 'assistant'
  text: string
  tier?: string | null
  exits?: string[]
  checklist?: string[]
  degraded?: string | null
  handoff?: HandoffView | null
  traceNote?: string | null
  ruleIds?: string[]
  /** 本轮建议标识：出口「照这个做」点击时回传给服务端 */
  advice?: { id: string; scenario: string | null } | null
  /** 动作确认话术为新增文案，需要「示例数据，待审核」标注 */
  placeholder?: boolean
  kb?: Array<{ kbId: string; title: string; version: string; sourceLevel: string }>
  evidenceNote?: string | null
}

function ChatInner() {
  const params = useSearchParams()
  const router = useRouter()
  const bootstrap = useCohortBootstrap()
  const initial = params.get('q') ?? ''
  /** 显式参数 > 首次选择 cookie > 已落库 users.cohort > PB-2；AR-24 的「先聊聊」会切到 PB-3 */
  const [cohort, setCohort] = useState<Cohort>(() =>
    resolveCohortFallback({
      param: params.get('cohort'),
      cookie: readChoiceCookie(),
      persisted: bootstrap.persistedCohort,
    }),
  )
  const [input, setInput] = useState(initial)
  const [turns, setTurns] = useState<ChatTurn[]>([])
  const [loading, setLoading] = useState(false)
  const [tier, setTier] = useState<string | null>(null)
  /** 流式阶段提示（FR-CHAT-04：已收到 / 读数据 / 生成结论） */
  const [stage, setStage] = useState<string | null>(null)
  /** 正在流式接收的正文片段 */
  const [streamingText, setStreamingText] = useState<string | null>(null)
  /** 夜间守卫跳转过来时带 night=1：顶栏换夜间态并说明原因 */
  const nightMode = params.get('night') === '1'
  const [nightTime, setNightTime] = useState<string | null>(null)
  /** 夜间「我能做什么」页内面板（不跳转） */
  const [nightPanelOpen, setNightPanelOpen] = useState(false)
  /** 「重新描述」提示：聚焦/回填输入，不产生一轮重复回答 */
  const [rephraseHint, setRephraseHint] = useState<string | null>(null)
  /** 夜间空态「直接说哪里不舒服」：只给一句示例并聚焦，不发送、不调接口 */
  const [inputExample, setInputExample] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const reactId = useId()
  const [sessionId, setSessionId] = useState(() => `s-${reactId.replace(/[^a-zA-Z0-9]/g, '')}`)
  /** StrictMode 会重复执行 effect：同一个 ?q= 只自动发送一次 */
  const autoSendGate = useRef(createAutoSendGate())
  /** 单次触发：上一轮请求未结束时忽略重复点击，避免一次点击发两次请求 */
  const sendingRef = useRef(false)

  // 会话管理：URL 或本地记录复用同一 sessionId，删除后立即换新
  useEffect(() => {
    const fromUrl = params.get('sessionId')
    const isNew = params.get('new') === '1'
    const stored = typeof window !== 'undefined' ? localStorage.getItem('resp-chat-session') : null
    const id = isNew ? `s-${Date.now().toString(36)}` : fromUrl ?? stored ?? sessionId
    setSessionId(id)
    if (typeof window !== 'undefined') localStorage.setItem('resp-chat-session', id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (params.get('night') === '1') setNightTime(timeLabel(new Date()))
  }, [params])

  useEffect(() => {
    // 入口卡没有具体问题就不自动发送：进对话先展示空态/话题选择
    if (!isConcreteQuestion(initial)) return
    // StrictMode 双执行/重渲染下，同一个 q 只发送一次（requestId 幂等语义不变）
    const key = `${initial}|${params.get('cohort') ?? ''}`
    if (!shouldAutoSend(autoSendGate.current, key)) return
    // 材料类/转人工入口不重发聊天，直接走与出口相同的导航映射（PG-15 / 转人工）
    const entryAction = resolveExitAction(initial)
    // 夜间不承接日间入口：材料页是白天页面，夜间守卫也会拦回，直接不跳
    if (nightMode && entryAction === 'visit_pack') return
    if (entryAction === 'visit_pack') {
      router.replace(`/reports/visit-pack?cohort=${encodeURIComponent(cohort)}`)
      return
    }
    if (entryAction === 'handoff') {
      void openHandoff()
      return
    }
    void send(initial)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 夜间主题铺满整页：body 底色同步换深，滚动到边界也不露白
  useEffect(() => {
    document.body.classList.toggle('night-backdrop', nightMode)
    return () => document.body.classList.remove('night-backdrop')
  }, [nightMode])

  function applyFinal(d: Record<string, unknown>) {
    const dd = d as {
      text: string
      tier?: string | null
      exits?: string[]
      checklist?: string[]
      degraded?: string | null
      handoff?: HandoffView | null
      scenario?: string | null
      ruleIds?: string[]
      auditRecorded?: boolean
      advice?: { id: string; scenario: string | null } | null
      placeholder?: boolean
      kb?: ChatTurn['kb']
      evidenceNote?: string | null
    }
    setTier(dd.tier ?? tier)
    const trace = refusalTrace({
      scenario: (dd.scenario ?? null) as Parameters<typeof refusalTrace>[0]['scenario'],
      tier: dd.tier ?? null,
      ruleIds: dd.ruleIds ?? [],
      auditRecorded: dd.auditRecorded === true,
    })
    setTurns((t) => [
      ...t,
      {
        role: 'assistant',
        text: dd.text,
        tier: dd.tier,
        // 夜间出口白名单：日间动作（生成沟通材料等）直接过滤，不渲染成卡
        exits: nightMode ? filterNightExits(dd.exits) : dd.exits,
        checklist: dd.checklist,
        degraded: dd.degraded,
        handoff: dd.handoff,
        traceNote: trace.note,
        ruleIds: dd.ruleIds ?? [],
        advice: dd.advice ?? null,
        placeholder: dd.placeholder === true,
        kb: dd.kb ?? [],
        evidenceNote: dd.evidenceNote ?? null,
      },
    ])
  }

  async function send(
    text: string,
    nextCohort: Cohort = cohort,
    action?:
      | { type: 'apply_advice'; adviceId: string; scenario?: string | null }
      | { type: 'device_clarify' }
      | { type: 'medical_advice' },
  ) {
    if (!text.trim() || sendingRef.current) return
    sendingRef.current = true
    if (nextCohort !== cohort) setCohort(nextCohort)
    setRephraseHint(null)
    setInputExample(null)
    setTurns((t) => [...t, { role: 'user', text }])
    setInput('')
    setLoading(true)
    setStage('已收到 · 正在查你的数据')
    setStreamingText(null)
    // 慢网兜底：超过 SLOW_LOAD_MS 未完成即中止，不再无限等待
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), SLOW_LOAD_MS)
    try {
      const requestId = `${sessionId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          text,
          sessionId,
          sessionTier: tier,
          requestId,
          cohort: nextCohort,
          ...(action ? { action } : {}),
        }),
        signal: controller.signal,
      })
      if (!res.ok) throw new Error('请求失败')

      const contentType = res.headers.get('content-type') ?? ''
      if (!contentType.includes('ndjson') || !res.body) {
        // 幂等回放或旧接口：一次性 JSON
        applyFinal(await res.json())
        return
      }

      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      let acc = ''
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split('\n')
        buffer = lines.pop() ?? ''
        for (const line of lines) {
          if (!line.trim()) continue
          const ev = JSON.parse(line) as
            | { type: 'ack'; text: string }
            | { type: 'stage'; stage: string; text: string }
            | { type: 'chunk'; text: string }
            | { type: 'final'; payload: Record<string, unknown> }
            | { type: 'error'; error: string; degraded: string }
          if (ev.type === 'ack' || ev.type === 'stage') {
            setStage(ev.text)
          } else if (ev.type === 'chunk') {
            acc += ev.text
            setStreamingText(acc)
            setStage(null)
          } else if (ev.type === 'final') {
            applyFinal(ev.payload)
            setStreamingText(null)
            setStage(null)
          } else if (ev.type === 'error') {
            setTurns((t) => [...t, { role: 'assistant', text: ev.error, degraded: ev.degraded }])
            setStage(null)
          }
        }
      }
    } catch (e) {
      setTurns((t) => [
        ...t,
        {
          role: 'assistant',
          text: isTimeoutError(e) ? SLOW_LOAD_NOTICE : '这次没生成好，请重新描述。',
          degraded: 'LLM',
        },
      ])
    } finally {
      clearTimeout(timer)
      sendingRef.current = false
      setLoading(false)
      setStage(null)
      setStreamingText(null)
    }
  }

  /**
   * 「重新描述」：只聚焦输入框并回填上一问，由用户改完再发；
   * 直接把按钮字面发出去会得到同一条回答，这里不产生重复轮次。
   */
  function rephrase(lastText: string) {
    if (lastText) setInput(lastText)
    setRephraseHint(
      '没关系，重新描述就行：是漏气、憋闷、口干、面罩不舒服，还是机器响/连不上？也可以直接转人工。',
    )
    requestAnimationFrame(() => inputRef.current?.focus())
  }

  /**
   * 夜间空态「直接说哪里不舒服」：输入引导，不是抽屉入口。
   * 只聚焦输入框并给一句示例，不发消息、不调接口、不打开「夜间可以做什么」面板。
   */
  function guideNightInput() {
    setInputExample('可以这样说：昨晚面罩一直漏气，醒来嗓子干。')
    requestAnimationFrame(() => inputRef.current?.focus())
  }

  /** 「照这个做」：带动作标识与上一条建议 id，服务端直接复述确认，不再走意图分类 */
  function applyAdvice(turn: ChatTurn) {
    if (!turn.advice?.id) {
      void send(APPLY_ADVICE_EXIT)
      return
    }
    void send(APPLY_ADVICE_EXIT, cohort, {
      type: 'apply_advice',
      adviceId: turn.advice.id,
      scenario: turn.advice.scenario,
    })
  }

  async function openHandoff(ticketId?: string, anchor = '') {
    let id = ticketId
    if (!id) {
      const res = await fetch('/api/handoff', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId, topic: 'user_request', trigger: 'user', priority: 'normal' }),
      })
      const d = await res.json()
      if (res.ok) id = d.ticket?.id
    }
    router.push(
      `/handoff?sessionId=${encodeURIComponent(sessionId)}${id ? `&ticket=${encodeURIComponent(id)}` : ''}${anchor}`,
    )
  }

  /** 最新一轮之前最近一条用户提问（「重新描述」回填用） */
  function lastUserTextBefore(index: number): string {
    for (let i = index - 1; i >= 0; i--) {
      const t = turns[i]
      if (t?.role === 'user') return t.text
    }
    return ''
  }

  /** 历史轮次的卡片：只读文字，不渲染 button/Link、无 onClick/href、不可聚焦 */
  function renderExitReadonly(e: string) {
    return (
      <span
        key={e}
        className="inline-flex items-center rounded-control border border-line px-3 py-1 text-sm text-ink-500"
      >
        {e}
      </span>
    )
  }

  /** 单条出口：急救 / 沟通材料导航 / 转人工 / PB-3 先聊 / 普通重发；每轮最多 2 个，其余收进「更多」 */
  function renderExit(e: string, turn: ChatTurn, index: number) {
    const action = resolveExitAction(e)
    if (action === 'call') {
      return (
        <a
          key={e}
          href="tel:120"
          className="inline-flex min-h-touch items-center rounded-control border border-action-700 px-3 text-sm text-action-700 transition-colors duration-[120ms] active:bg-action-50"
        >
          {e}
        </a>
      )
    }
    if (action === 'visit_pack') {
      // 兜底：夜间即使数据里漏了过滤，也不渲染材料入口
      if (nightMode) return null
      return (
        <Link
          key={e}
          href={`/reports/visit-pack?cohort=${encodeURIComponent(cohort)}`}
          className="inline-flex min-h-touch items-center rounded-control border border-line-strong px-3 text-sm text-ink-700 transition-colors duration-[120ms] active:bg-surface-2"
        >
          {e}
        </Link>
      )
    }
    if (action === 'handoff') {
      return (
        <button
          key={e}
          type="button"
          onClick={() =>
            void openHandoff(
              turn.handoff?.id,
              /留言/.test(e) ? '#handoff-message' : /通知家人/.test(e) ? '#handoff-phone' : '',
            )
          }
          className="min-h-touch rounded-control border border-line-strong px-3 text-sm text-ink-700 transition-colors duration-[120ms] active:bg-surface-2"
        >
          {e}
        </button>
      )
    }
    if (action === 'apply_advice') {
      return (
        <button
          key={e}
          type="button"
          onClick={() => applyAdvice(turn)}
          className="min-h-touch rounded-control border border-line-strong px-3 text-sm text-ink-700 transition-colors duration-[120ms] active:bg-surface-2"
        >
          {e}
        </button>
      )
    }
    if (action === 'medical_advice') {
      return (
        <button
          key={e}
          type="button"
          // 「就医」给固定 SA-6 + 120/转人工，不把出口文案当普通提问重发
          onClick={() => void send(e, cohort, { type: 'medical_advice' })}
          className="min-h-touch rounded-control border border-line-strong px-3 text-sm text-ink-700 transition-colors duration-[120ms] active:bg-surface-2"
        >
          {e}
        </button>
      )
    }
    if (action === 'device_clarify') {
      return (
        <button
          key={e}
          type="button"
          // QC-5：候选不原样发送，改为服务端二次分流引导
          onClick={() => void send(e, cohort, { type: 'device_clarify' })}
          className="min-h-touch rounded-control border border-line-strong px-3 text-sm text-ink-700 transition-colors duration-[120ms] active:bg-surface-2"
        >
          {e}
        </button>
      )
    }
    if (action === 'rephrase') {
      return (
        <button
          key={e}
          type="button"
          // 「重新描述」只聚焦输入并回填上一问，不发送按钮文字
          onClick={() => rephrase(lastUserTextBefore(index))}
          className="min-h-touch rounded-control border border-line-strong px-3 text-sm text-ink-700 transition-colors duration-[120ms] active:bg-surface-2"
        >
          {e}
        </button>
      )
    }
    if (action === 'pb3_chat') {
      return (
        <button
          key={e}
          type="button"
          onClick={() => void send(PB3_PROMPT, PB3_COHORT)}
          className="min-h-touch rounded-control border border-line-strong px-3 text-sm text-ink-700 transition-colors duration-[120ms] active:bg-surface-2"
        >
          {e}
        </button>
      )
    }
    return (
      <button
        key={e}
        type="button"
        onClick={() => void send(e)}
        className="min-h-touch rounded-control border border-line-strong px-3 text-sm text-ink-700 transition-colors duration-[120ms] active:bg-surface-2"
      >
        {e}
      </button>
    )
  }

  const lastAssistant = latestAssistantIndex(turns)

  return (
    <main
      className={`mx-auto flex h-dvh min-h-dvh max-w-md flex-col px-4 py-4${nightMode ? ' night-theme' : ''}`}
    >
      <AppBar
        title="对话"
        backHref="/"
        backLabel="首页"
        night={nightMode}
        timeLabel={nightMode ? nightTime ?? undefined : undefined}
        right={
          <AppBarAction href={`/handoff?sessionId=${encodeURIComponent(sessionId)}`} label="转人工">
            转人工
          </AppBarAction>
        }
      />

      <DisclaimerOverlay />

      {nightMode ? (
        <p className="mt-2 rounded-card border border-night-line bg-night-bg p-3 text-body-sm text-night-text">
          现在是夜间简短模式，明早再看报告。你可以先告诉我哪里不舒服。
        </p>
      ) : null}

      {/* SA-1 常驻：移出 role="log" 滚动区，消息再多也不随对话滚走（方案 §4.4） */}
      <div className="mt-2 shrink-0">
        <Disclaimer text={disclaimerText('SA-1', { short: true })} />
      </div>

      <div className="mt-2 flex justify-end gap-3">
        {nightMode ? (
          // 夜间不可跳白天页面：改为页内面板，只列夜间可用项
          <NightEntries
            open={nightPanelOpen}
            panelId="night-entries-header"
            onToggle={() => setNightPanelOpen((v) => !v)}
            onSelect={(id) => {
              setNightPanelOpen(false)
              if (id === 'handoff') {
                void openHandoff()
                return
              }
              requestAnimationFrame(() => inputRef.current?.focus())
            }}
          />
        ) : (
          <>
            <Link
              href="/capabilities"
              className="inline-flex min-h-touch items-center text-meta text-ink-600 underline transition-colors duration-[120ms] active:bg-surface-2"
            >
              我能做什么
            </Link>
            <Link
              href="/sessions"
              className="inline-flex min-h-touch items-center text-meta text-ink-600 underline transition-colors duration-[120ms] active:bg-surface-2"
            >
              会话管理
            </Link>
          </>
        )}
      </div>

      <div
        className="mt-1 min-h-0 min-w-0 flex-1 space-y-3 overflow-y-auto"
        role="log"
        aria-live="polite"
        aria-label="对话消息"
      >
        {turns.length === 0 && !loading && !stage && !streamingText ? (
          <>
            <StateBlock
              kind="empty"
              text="先说一句就行，或者看看我能做什么。"
              action={
                nightMode
                  ? // 输入引导：只聚焦输入并给一句示例，不打开任何面板
                    { label: '直接说哪里不舒服', onClick: guideNightInput }
                  : { label: '看看你能做什么', href: '/capabilities' }
              }
              secondaryAction={{ label: '转人工', href: `/handoff?sessionId=${encodeURIComponent(sessionId)}` }}
            />
            <div className="flex flex-wrap gap-2">
              {nightMode ? (
                // 夜间只留症状引导卡（说一句就能答）；动作卡/日间功能入口不渲染
                NIGHT_SYMPTOM_CHIPS.map((q) => (
                  <button
                    key={q}
                    type="button"
                    disabled={loading}
                    onClick={() => void send(q)}
                    className="min-h-touch rounded-control border border-line-strong px-3 text-sm text-ink-700 disabled:opacity-50 transition-colors duration-[120ms] active:bg-surface-2"
                  >
                    {q}
                  </button>
                ))
              ) : cohort === 'PB-3' ? (
                // PB-3 入口卡（没有设备？先聊聊）进对话：先选话题，点选才发送，不自动发消息
                <>
                  <p className="w-full text-meta text-ink-600">先选一个话题，或者直接说你的情况。</p>
                  {PB3_TOPICS.map((t) => (
                    <button
                      key={t}
                      type="button"
                      disabled={loading}
                      onClick={() => void send(t, PB3_COHORT)}
                      className="min-h-touch rounded-control border border-line-strong px-3 text-sm text-ink-700 disabled:opacity-50 transition-colors duration-[120ms] active:bg-surface-2"
                    >
                      {t}
                    </button>
                  ))}
                </>
              ) : (
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => void send(PB3_QUICK_ASK_LABEL, PB3_COHORT)}
                  className="min-h-touch rounded-control border border-line-strong px-3 text-sm text-ink-700 disabled:opacity-50 transition-colors duration-[120ms] active:bg-surface-2"
                >
                  {PB3_QUICK_ASK_LABEL}
                </button>
              )}
            </div>
          </>
        ) : null}
        {turns.map((t, i) =>
          t.role === 'user' ? (
            <div key={i} className="flex justify-end">
              {/* 用户气泡不再用纯黑反白：浅底 + 深字，降低视觉抢眼（方案 §4.4） */}
              <p className="min-w-0 max-w-[80%] break-words rounded-card border border-line bg-surface-2 px-3 py-2 text-sm text-ink-900">
                {t.text}
              </p>
            </div>
          ) : (
            <div key={i} className="space-y-2">
              <div className="rounded-card border border-line bg-surface p-3">
                <p className="whitespace-pre-line break-words text-sm text-ink-900">
                  {t.text}
                  {shouldShowSelfCheckNote(t.ruleIds) || t.placeholder ? <PlaceholderBadge /> : null}
                </p>
                {t.degraded ? (
                  <p className="mt-1 text-meta text-watch-700">
                    回答方式：简化
                    <PlaceholderBadge />
                  </p>
                ) : null}
                {t.traceNote ? (
                  <p className="mt-1 text-meta text-ink-600">{t.traceNote}</p>
                ) : null}
                {t.kb && t.kb.length > 0 ? (
                  <p className="mt-1 text-meta text-ink-600">
                    依据：
                    {t.kb.map((r) => `${r.sourceLevel} ${r.kbId} ${r.title}（${r.version}）`).join('；')}
                    <PlaceholderBadge />
                  </p>
                ) : null}
                {t.evidenceNote ? (
                  <p className="mt-1 text-meta text-watch-700">{t.evidenceNote}</p>
                ) : null}
              </div>
              {t.checklist && t.checklist.length > 0 ? (
                <ul className="ml-1 space-y-1 text-sm text-ink-600">
                  {t.checklist.map((c) => (
                    <li key={c}>· {c}</li>
                  ))}
                </ul>
              ) : null}
              {t.handoff ? (
                <div className="rounded-card border border-watch-700/40 bg-watch-50 p-3 text-sm text-watch-700">
                  <p>
                    已生成人工服务单草稿 <strong>{t.handoff.id}</strong>，提交前需要你确认。
                  </p>
                  <p className="mt-1 text-meta">{t.handoff.notice}</p>
                  {i === lastAssistant ? (
                    <Link
                      href={`/handoff?sessionId=${encodeURIComponent(sessionId)}&ticket=${encodeURIComponent(t.handoff.id)}`}
                      className="mt-2 inline-flex min-h-touch items-center rounded-control border border-watch-700/50 px-3 text-sm transition-colors duration-[120ms] active:bg-watch-700/10"
                    >
                      {t.handoff.merged ? '查看合并后的人工服务单' : '查看并确认转人工'}
                    </Link>
                  ) : (
                    // 历史轮次不提供建单/确认入口，只保留只读说明
                    <p className="mt-2 text-meta">
                      {t.handoff.merged ? '查看合并后的人工服务单' : '查看并确认转人工'}
                    </p>
                  )}
                </div>
              ) : null}
              {t.exits && t.exits.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {i === lastAssistant ? (
                    <>
                      {/* 每轮出口 ≤2：1 主行动 + 1 退路，第三项起收进「更多」（§5.3.1/§5.3.2） */}
                      {t.exits.slice(0, 2).map((e) => renderExit(e, t, i))}
                      {t.exits.length > 2 ? (
                        <details className="w-full">
                          <summary className="inline-flex min-h-touch items-center rounded-control border border-line-strong px-3 text-sm text-ink-600 transition-colors duration-[120ms] active:bg-surface-2">
                            更多
                          </summary>
                          <div className="mt-2 flex flex-wrap gap-2">
                            {t.exits.slice(2).map((e) => renderExit(e, t, i))}
                          </div>
                        </details>
                      ) : null}
                    </>
                  ) : (
                    // 历史轮次：卡片灰化为只读文字，不渲染 button/Link、无 onClick/href
                    t.exits.map((e) => renderExitReadonly(e))
                  )}
                </div>
              ) : null}
              {t.degraded && i === lastAssistant ? (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      rephrase(turns.slice(0, i).reverse().find((x) => x.role === 'user')?.text ?? '')
                    }
                    className="min-h-touch rounded-control border border-line-strong px-3 text-sm text-ink-700 transition-colors duration-[120ms] active:bg-surface-2"
                  >
                    重新描述
                  </button>
                  <Link
                    href={`/handoff?sessionId=${encodeURIComponent(sessionId)}`}
                    className="min-h-touch rounded-control border border-line-strong px-3 text-sm text-ink-700 transition-colors duration-[120ms] active:bg-surface-2"
                  >
                    转人工
                  </Link>
                </div>
              ) : null}
            </div>
          ),
        )}
        {streamingText !== null ? (
          <div className="rounded-card border border-line bg-surface p-3">
            <p className="whitespace-pre-line break-words text-sm text-ink-900">{streamingText}</p>
            <p className="mt-1 text-meta text-ink-600">正在输出…</p>
          </div>
        ) : null}
        {stage ? <p className="text-sm text-ink-600">{stage}</p> : null}
        {loading && !stage && streamingText === null ? <p className="text-sm text-ink-600">生成中…</p> : null}
      </div>

      {inputExample ? (
        <p className="mt-2 text-meta text-ink-600">
          {inputExample}
          <PlaceholderBadge />
        </p>
      ) : null}

      {rephraseHint ? (
        <p className="mt-2 text-meta text-ink-600">
          {rephraseHint}
          <PlaceholderBadge />
        </p>
      ) : null}

      <form
        className="mt-3 flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          void send(input)
        }}
      >
        <input
          ref={inputRef}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="继续问…"
          className="min-h-input min-w-0 flex-1 rounded-control border border-line-strong px-3 text-sm"
        />
        <button type="submit" className="min-h-input shrink-0 rounded-control bg-brand-700 px-4 text-sm text-white transition-colors duration-[120ms] active:bg-brand-800">
          发送
        </button>
      </form>
    </main>
  )
}

export default function ChatPage() {
  return (
    <Suspense fallback={<p className="p-4 text-sm text-ink-600">加载中…</p>}>
      <ChatInner />
    </Suspense>
  )
}
