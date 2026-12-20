'use client'

import { Suspense, useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { disclaimerText } from '@/lib/guard/disclaimers'
import { Disclaimer } from '@/components/Disclaimer'
import { PlaceholderBadge } from '@/components/PlaceholderBadge'
import { AppBar, AppBarAction } from '@/components/AppBar'
import { HandoffTranscript } from '@/components/HandoffTranscript'
import { StateBlock } from '@/components/cards'
import { SLOW_LOAD_MS, SLOW_LOAD_NOTICE, isSlowLoad, isTimeoutError } from '@/lib/ui/fetch'
import type { ServiceWindowState } from '@/lib/handoff/service-window'

interface SlaView {
  status: string
  statusText: string
  waitMinutes: number
  targetMinutes: number
  waitHintMinutes: number
  remainingMinutes: number
  overdue: boolean
  fallback: boolean
  urgentAlarm: boolean
  firstResponseMinutes: number | null
  label: string
}

interface TicketView {
  id: string
  sessionId: string
  topic: string
  topicLabel: string
  trigger: string
  priority: 'urgent' | 'high' | 'normal'
  status: string
  contextSummary: Record<string, unknown>
  statusHistory: Array<{ status: string; at: string; by: string; note?: string }>
  messages: Array<{ role: string; content: string; at: string }>
  callback: { phone: string; window: string; createdAt: string } | null
  userExpectation: string | null
  recommendedAction: string | null
  mergedCount: number
  createdAt: string
  confirmedAt: string | null
  queuedAt: string | null
  pickedUpAt: string | null
  firstReplyAt: string | null
  resolvedAt: string | null
  closedAt: string | null
  sla: SlaView
}

const STATUS_TEXT: Record<string, string> = {
  draft: '草稿',
  pending_confirm: '待你确认',
  submitted: '已提交',
  queued: '排队中',
  processing: '处理中',
  escalated: '已升级',
  resolved: '已解决',
  closed: '已关闭',
  cancelled: '已取消',
  expired: '已失效',
}

const PRIORITY_TEXT: Record<string, string> = {
  urgent: '紧急',
  high: '高',
  normal: '常规',
}

const TERMINAL = ['resolved', 'closed', 'cancelled', 'expired']

function time(value: string | null): string {
  if (!value) return ''
  return new Date(value).toLocaleString('zh-CN', { hour12: false })
}

function ctxNumber(ctx: Record<string, unknown>, key: string): number {
  const v = ctx[key]
  return Array.isArray(v) ? v.length : 0
}

/** FR-CHAT-07 异常分支：排队超时/非服务时段给「留言 / 预约回电 / 自助材料」三选一 */
function FallbackChoices({ nonService }: { nonService: boolean }) {
  return (
    <div className="mt-3 rounded-card border border-watch-700/50 bg-watch-50 p-3 text-sm text-watch-700">
      <p>
        {nonService
          ? '当前为非服务时段，可以先选一个，不用一直等：'
          : '当前排队较长，可以先选一个，不用一直等：'}
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        <a
          href="#handoff-message"
          className="inline-flex min-h-touch items-center rounded-control border border-watch-700/50 px-3 transition-colors duration-[120ms] active:bg-watch-700/10"
        >
          留言
        </a>
        <a
          href="#handoff-phone"
          className="inline-flex min-h-touch items-center rounded-control border border-watch-700/50 px-3 transition-colors duration-[120ms] active:bg-watch-700/10"
        >
          预约回电
        </a>
        <Link
          href="/reports/visit-pack"
          className="inline-flex min-h-touch items-center rounded-control border border-watch-700/50 px-3 transition-colors duration-[120ms] active:bg-watch-700/10"
        >
          查看自助材料
        </Link>
      </div>
    </div>
  )
}

function HandoffInner() {
  const params = useSearchParams()
  const initialTicketId = params.get('ticket')
  const [sessionId] = useState(() => {
    const fromUrl = params.get('sessionId')
    if (fromUrl) return fromUrl
    if (typeof window !== 'undefined') {
      return localStorage.getItem('resp-handoff-session') ?? `s-${Date.now()}`
    }
    return `s-${Date.now()}`
  })
  const [tickets, setTickets] = useState<TicketView[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(initialTicketId)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const autoCreated = useRef(false)
  const [message, setMessage] = useState('')
  const [phone, setPhone] = useState('')
  const [callbackWindow, setCallbackWindow] = useState('尽快')
  const [service, setService] = useState<ServiceWindowState | null>(null)
  /** 夜间极简态：服务端按 APP_NOW 判定，也可用 ?night=1 显式指定（演示/测试） */
  const [night, setNight] = useState(() => params.get('night') === '1')

  useEffect(() => {
    if (typeof window !== 'undefined') localStorage.setItem('resp-handoff-session', sessionId)
  }, [sessionId])

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    // 慢网 12s 兜底：超时即中止，给重试/回对话出口，不停在「加载中…」
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), SLOW_LOAD_MS)
    try {
      const res = await fetch(`/api/handoff?sessionId=${encodeURIComponent(sessionId)}`, {
        signal: controller.signal,
      })
      const d = await res.json().catch(() => ({}))
      // 5xx / 非 JSON 不直接把服务端原文摊给用户，统一给可读说明与出口
      if (!res.ok) throw new Error('服务暂时不可用')
      const list = (d.tickets ?? []) as TicketView[]
      setTickets(list)
      setService((d.serviceWindow ?? null) as ServiceWindowState | null)
      if (d.night === true) setNight(true)
      setSelectedId((id) => id ?? list[0]?.id ?? null)
      // 用户点「转人工」进入本页即生成可见草稿；仍需确认后才提交（AC-29）
      if (list.length === 0 && !initialTicketId && !autoCreated.current) {
        autoCreated.current = true
        await createDraft('user_request')
      }
    } catch (e) {
      setError(
        isSlowLoad(e) || isTimeoutError(e)
          ? SLOW_LOAD_NOTICE
          : '这次没加载出来，可以重试，或先在对话里继续。',
      )
    } finally {
      clearTimeout(timer)
      setLoading(false)
    }
  }, [sessionId])

  useEffect(() => {
    void load()
  }, [load])

  // 夜间主题铺满整页（body 底色同步换深）
  useEffect(() => {
    document.body.classList.toggle('night-backdrop', night)
    return () => document.body.classList.remove('night-backdrop')
  }, [night])

  function replace(ticket: TicketView) {
    setTickets((list) => list.map((t) => (t.id === ticket.id ? ticket : t)))
  }

  async function patch(id: string, body: Record<string, unknown>, okText: string) {
    setError(null)
    try {
      const res = await fetch(`/api/handoff/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError('这一步没成功，可以重试；也可以先在对话里继续。')
        return
      }
      replace(d.ticket as TicketView)
      setNotice(okText)
    } catch {
      setError('这一步没成功，可以重试；也可以先在对话里继续。')
    }
  }

  async function createDraft(topic: string) {
    setError(null)
    try {
      const res = await fetch('/api/handoff', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId, topic, trigger: 'user', priority: 'normal' }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError('这次没建成服务单，可以重试；也可以先在对话里继续。')
        return
      }
      setTickets((list) => [d.ticket as TicketView, ...list])
      setSelectedId((d.ticket as TicketView).id)
      setNotice(d.notice)
    } catch {
      setError('这次没建成服务单，可以重试；也可以先在对话里继续。')
    }
  }

  async function sendMessage(id: string) {
    if (!message.trim()) return
    await patch(id, { action: 'message', content: message }, '留言已记录。')
    setMessage('')
  }

  async function sendCallback(id: string) {
    await patch(id, { action: 'callback', phone, window: callbackWindow }, '回电已登记。')
    setPhone('')
  }

  const selected = tickets.find((t) => t.id === selectedId) ?? tickets[0] ?? null
  const active = selected ? !TERMINAL.includes(selected.status) : false
  const fromChat = Boolean(initialTicketId)
  const chatHref = `/chat?sessionId=${encodeURIComponent(sessionId)}&night=1`
  const nightsCount = ctxNumber(selected?.contextSummary ?? {}, 'recentNights')
  const nonService = service !== null && !service.canTransfer
  const needsFallback = Boolean(selected && active && (nonService || selected.sla.fallback))

  // 夜间精简版：一处非服务时段说明 + 已带过去的关键信息 + 确认主行动 + 120/返回备选
  if (night) {
    return (
      <main className="night-theme mx-auto flex min-h-dvh max-w-md flex-col gap-3 px-4 py-6">
        <AppBar
          title={
            <>
              人工服务
              <PlaceholderBadge />
            </>
          }
          backHref={chatHref}
          backLabel="对话"
        />

        {/* 非服务时段说明只出现一次：夜间不再叠「SA-5 + 独立提示条」两处 */}
        {service ? <Disclaimer text={disclaimerText('SA-5', { serviceOpen: service.open })} /> : null}

        {error ? (
          <div className="rounded-card border border-action-700/40 bg-action-50 p-3 text-sm text-action-700">
            <p>{error}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void load()}
                className="min-h-touch rounded-control border border-action-700 px-3 text-sm text-action-700 transition-colors duration-[120ms] active:bg-action-50"
              >
                重试
              </button>
              <Link
                href={chatHref}
                className="inline-flex min-h-touch items-center rounded-control border border-action-700 px-3 text-sm text-action-700 transition-colors duration-[120ms] active:bg-action-50"
              >
                返回对话
              </Link>
              <Link
                href="/reports/visit-pack"
                className="inline-flex min-h-touch items-center rounded-control border border-action-700 px-3 text-sm text-action-700 transition-colors duration-[120ms] active:bg-action-50"
              >
                查看自助材料
              </Link>
            </div>
          </div>
        ) : null}

        {notice ? (
          <p className="rounded-card border border-good-700/40 bg-good-50 p-3 text-sm text-good-700">{notice}</p>
        ) : null}

        {loading ? <p className="text-sm text-ink-600">加载中…</p> : null}

        {/* 已带过去的关键信息（夜间不展开原文，避免长内容） */}
        {fromChat && selected ? (
          <p className="rounded-card border border-brand-700/40 bg-brand-50 p-3 text-sm text-brand-800">
            {nightsCount > 0
              ? `已带上近 ${nightsCount} 个夜晚的数据，你不需要再讲一遍。`
              : '已带上这段对话，你不需要再讲一遍。'}
          </p>
        ) : null}

        {selected ? (
          <>
            <p className="text-meta text-ink-600">
              服务单 {selected.id} · {STATUS_TEXT[selected.status] ?? selected.status}
            </p>
            {selected.status === 'pending_confirm' ? (
              service && !service.canTransfer ? (
                <p className="rounded-card border border-watch-700/50 bg-watch-50 p-2 text-meta text-watch-700">
                  当前为非服务时段，提交前可先留言或预约回电；下一个服务时段会有人跟进。
                </p>
              ) : (
                <button
                  type="button"
                  onClick={() => void patch(selected.id, { action: 'confirm' }, '已提交，进入人工队列。')}
                  className="min-h-touch w-full rounded-control bg-brand-700 px-3 text-sm text-white transition-colors duration-[120ms] active:bg-brand-800"
                >
                  确认并转人工
                </button>
              )
            ) : (
              <p className="text-sm text-ink-700">
                已{STATUS_TEXT[selected.status] ?? selected.status}，有人接手后会在这里更新。
              </p>
            )}

            {needsFallback ? (
              <div className="rounded-card border border-watch-700/50 bg-watch-50 p-3 text-sm text-watch-700">
                <p>当前为非服务时段，可以先选一个，不用一直等：</p>
                <div className="mt-2 space-y-2">
                  <div>
                    <label className="text-meta" htmlFor="night-handoff-message">
                      留言
                    </label>
                    <textarea
                      id="night-handoff-message"
                      value={message}
                      maxLength={1000}
                      onChange={(e) => setMessage(e.target.value)}
                      className="mt-1 min-h-[56px] w-full rounded-control border border-line-strong p-2 text-sm"
                      placeholder="例如：希望明天上午联系"
                    />
                    <button
                      type="button"
                      onClick={() => void sendMessage(selected.id)}
                      className="mt-1 min-h-touch rounded-control border border-watch-700/50 px-3 transition-colors duration-[120ms] active:bg-watch-700/10"
                    >
                      提交留言
                    </button>
                  </div>
                  <div>
                    <label className="text-meta" htmlFor="night-handoff-phone">
                      预约回电
                    </label>
                    <div className="mt-1 flex gap-2">
                      <input
                        id="night-handoff-phone"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        inputMode="tel"
                        maxLength={11}
                        className="min-h-touch min-w-0 flex-1 rounded-control border border-line-strong px-2 text-sm"
                        placeholder="11 位手机号"
                      />
                      <select
                        value={callbackWindow}
                        onChange={(e) => setCallbackWindow(e.target.value)}
                        aria-label="回电时段"
                        className="min-h-touch rounded-control border border-line-strong px-2 text-sm"
                      >
                        <option value="尽快">尽快</option>
                        <option value="今天下午">今天下午</option>
                        <option value="今天晚上">今天晚上</option>
                        <option value="明天上午">明天上午</option>
                      </select>
                    </div>
                    <button
                      type="button"
                      onClick={() => void sendCallback(selected.id)}
                      className="mt-1 min-h-touch rounded-control border border-watch-700/50 px-3 transition-colors duration-[120ms] active:bg-watch-700/10"
                    >
                      登记回电
                    </button>
                  </div>
                  <Link
                    href="/reports/visit-pack"
                    className="inline-flex min-h-touch items-center rounded-control border border-watch-700/50 px-3 transition-colors duration-[120ms] active:bg-watch-700/10"
                  >
                    查看自助材料
                  </Link>
                </div>
              </div>
            ) : null}
          </>
        ) : !loading ? (
          <p className="text-sm text-ink-600">还没有人工服务单，可以先回对话说「转人工」。</p>
        ) : null}

        <div className="flex flex-wrap gap-2">
          <a
            href="tel:120"
            className="inline-flex min-h-touch items-center rounded-control bg-action-700 px-4 text-sm text-white transition-colors duration-[120ms] active:opacity-80"
          >
            拨打 120
          </a>
          <Link
            href={chatHref}
            className="inline-flex min-h-touch items-center rounded-control border border-line-strong px-4 text-sm text-ink-700 transition-colors duration-[120ms] active:bg-surface-2"
          >
            返回对话
          </Link>
        </div>
      </main>
    )
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-4 px-4 py-6">
      <AppBar
        title={
          <>
            人工服务
            <PlaceholderBadge />
          </>
        }
        backHref="/"
        backLabel="首页"
        right={<AppBarAction href="/chat" label="对话">对话</AppBarAction>}
      />

      {/* SA-5 按服务时段选版本（Q5）：只有服务时段才出现「正在转接」 */}
      {service ? <Disclaimer text={disclaimerText('SA-5', { serviceOpen: service.open })} /> : null}

      <p className="text-sm text-ink-600">
        人工服务单草稿已由助手填好，<strong>提交前需要你确认</strong>；24 小时未确认会自动失效。
      </p>

      {/* 服务时段口径只由上方 SA-5 说明一次（Q5），页面不再重复「非服务时段」提示条 */}

      {fromChat ? (
        <p className="rounded-card border border-brand-700/40 bg-brand-50 p-3 text-sm text-brand-800">
          {ctxNumber(selected?.contextSummary ?? {}, 'recentNights') > 0
            ? `已带上近 ${ctxNumber(
                selected?.contextSummary ?? {},
                'recentNights',
              )} 个夜晚的数据，你不需要再讲一遍。需要回看对话时展开下方「查看已带过去的信息」。`
            : '已带上这段对话，你不需要再讲一遍。需要回看时展开下方「查看已带过去的信息」。'}
        </p>
      ) : null}

      {notice ? (
        <p className="rounded-card border border-good-700/40 bg-good-50 p-3 text-sm text-good-700">{notice}</p>
      ) : null}
      {error ? (
        <div className="rounded-card border border-action-700/40 bg-action-50 p-3 text-sm text-action-700">
          <p>{error}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void load()}
              className="min-h-touch rounded-control border border-action-700 px-3 text-sm text-action-700 transition-colors duration-[120ms] active:bg-action-50"
            >
              重试
            </button>
            <Link
              href={`/chat?sessionId=${encodeURIComponent(sessionId)}`}
              className="inline-flex min-h-touch items-center rounded-control border border-action-700 px-3 text-sm text-action-700 transition-colors duration-[120ms] active:bg-action-50"
            >
              回到对话
            </Link>
            <Link
              href="/"
              className="inline-flex min-h-touch min-w-touch items-center justify-center rounded-control border border-action-700 px-3 text-sm text-action-700 transition-colors duration-[120ms] active:bg-action-50"
            >
              返回首页
            </Link>
            <Link
              href="/reports/visit-pack"
              className="inline-flex min-h-touch items-center rounded-control border border-action-700 px-3 text-sm text-action-700 transition-colors duration-[120ms] active:bg-action-50"
            >
              查看自助材料
            </Link>
          </div>
        </div>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => void createDraft('device_fault')}
          className="min-h-touch rounded-control border border-line-strong px-3 text-sm transition-colors duration-[120ms] active:bg-surface-2"
        >
          新建设备问题服务单
        </button>
        <button
          type="button"
          onClick={() => void createDraft('data_question')}
          className="min-h-touch rounded-control border border-line-strong px-3 text-sm transition-colors duration-[120ms] active:bg-surface-2"
        >
          新建数据问题服务单
        </button>
        <button
          type="button"
          onClick={() => void load()}
          className="min-h-touch rounded-control border border-line-strong px-3 text-sm transition-colors duration-[120ms] active:bg-surface-2"
        >
          刷新状态
        </button>
      </div>

      {loading ? <p className="text-sm text-ink-600">加载中…</p> : null}

      {tickets.length === 0 && !loading ? (
        <StateBlock
          kind="empty"
          text="还没有人工服务单。可以先在对话里说「转人工」，或从上方新建。"
          action={{ label: '去对话说转人工', href: `/chat?sessionId=${encodeURIComponent(sessionId)}` }}
          secondaryAction={{ label: '新建设备故障草稿', onClick: () => void createDraft('device_fault') }}
        />
      ) : null}

      {tickets.length > 1 ? (
        <div className="flex flex-wrap gap-1 text-meta">
          {tickets.map((t) => {
            const isCurrent = t.id === selected?.id
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSelectedId(t.id)}
                aria-pressed={isCurrent}
                className={`inline-flex min-h-touch items-center rounded-control border px-2 ${
                  isCurrent ? 'border-l-2 border-brand-700 text-ink-900' : 'border-line text-ink-600'
                } transition-colors duration-[120ms] active:bg-surface-2`}
              >
                {/* 选中态不只靠颜色：左侧 2px 竖线 + 「当前」文字，灰度截图仍可辨 */}
                {isCurrent ? <span className="mr-1 font-medium text-ink-900">当前</span> : null}
                {t.id} · {t.topicLabel}
              </button>
            )
          })}
        </div>
      ) : null}

      {selected ? (
        <section className="rounded-card border border-line bg-surface p-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              {/* 页面标题是「人工服务」，正文卡片标题不再重复「转人工」动作名 */}
              <p className="text-sm font-medium">人工服务单</p>
              <p className="text-meta text-ink-600">
                服务单 {selected.id} · {selected.topicLabel} ·{' '}
                {PRIORITY_TEXT[selected.priority] ?? selected.priority} · {time(selected.createdAt)}
                {selected.mergedCount > 0 ? (
                  <span className="ml-1">已合并 {selected.mergedCount} 次跟进</span>
                ) : null}
              </p>
            </div>
            <span className="rounded-full bg-surface-2 px-2 py-1 text-meta text-ink-700">
              {STATUS_TEXT[selected.status] ?? selected.status}
            </span>
          </div>

          <dl className="mt-2 space-y-1 text-meta text-ink-600">
            <div className="flex justify-between gap-2">
              <dt>排队提示</dt>
              <dd className={selected.sla.overdue ? 'text-action-700' : ''}>{selected.sla.label}</dd>
            </div>
            {selected.sla.fallback ? (
              <div className="text-watch-700">
                当前排队较长，已为你保留服务单，可先留言；回复时间以服务时段为准。
              </div>
            ) : null}
            {selected.sla.urgentAlarm ? (
              <div className="text-action-700">紧急服务单已触发安全提醒，服务时段会优先处理。</div>
            ) : null}
            {selected.recommendedAction ? (
              <div className="flex justify-between gap-2">
                <dt>建议动作</dt>
                <dd className="text-right">{selected.recommendedAction}</dd>
              </div>
            ) : null}
          </dl>

          <details className="mt-2 text-meta text-ink-600">
            <summary className="inline-flex min-h-touch cursor-pointer items-center transition-colors duration-[120ms] active:bg-surface-2">查看已带过去的信息</summary>
            <HandoffTranscript contextSummary={selected.contextSummary} />
            <pre className="mt-1 whitespace-pre-wrap rounded-card bg-canvas p-2">
              {String(selected.contextSummary.readable ?? '暂无摘要')}
            </pre>
          </details>

          {selected.status === 'pending_confirm' ? (
            <div className="mt-3">
              {service && !service.canTransfer ? (
                <p className="rounded-card border border-watch-700/50 bg-watch-50 p-2 text-meta text-watch-700">
                  当前为非服务时段，可先留言、预约回电，或查看自助材料；下一个服务时段会有人跟进。紧急情况请拨打 120。
                </p>
              ) : (
                <button
                  type="button"
                  onClick={() => void patch(selected.id, { action: 'confirm' }, '已提交，进入人工队列。')}
                  className="min-h-touch w-full rounded-control bg-brand-700 px-3 text-sm text-white transition-colors duration-[120ms] active:bg-brand-800"
                >
                  确认并转人工
                </button>
              )}
              <button
                type="button"
                onClick={() => void patch(selected.id, { action: 'cancel' }, '已取消。')}
                className="mt-2 min-h-touch w-full rounded-control border border-line-strong px-3 text-sm transition-colors duration-[120ms] active:bg-surface-2"
              >
                不用
              </button>
            </div>
          ) : null}

          {needsFallback ? <FallbackChoices nonService={nonService} /> : null}

          {active ? (
            <>
              <div className="mt-3 border-t border-line pt-3">
                <label className="text-meta text-ink-600" htmlFor="handoff-message">
                  留言（坐席会看到，不必重复描述）
                </label>
                <textarea
                  id="handoff-message"
                  value={message}
                  maxLength={1000}
                  onChange={(e) => setMessage(e.target.value)}
                  className="mt-1 min-h-[72px] w-full rounded-control border border-line-strong p-2 text-sm"
                  placeholder="例如：希望晚上 7 点后联系"
                />
                <button
                  type="button"
                  onClick={() => void sendMessage(selected.id)}
                  className="mt-1 min-h-touch rounded-control border border-line-strong px-3 text-sm transition-colors duration-[120ms] active:bg-surface-2"
                >
                  提交留言
                </button>
              </div>

              <div className="mt-3 border-t border-line pt-3">
                <label className="text-meta text-ink-600" htmlFor="handoff-phone">
                  预约回电
                </label>
                <div className="mt-1 flex gap-2">
                  <input
                    id="handoff-phone"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    inputMode="tel"
                    maxLength={11}
                    className="min-h-touch min-w-0 flex-1 rounded-control border border-line-strong px-2 text-sm"
                    placeholder="11 位手机号"
                  />
                  <select
                    value={callbackWindow}
                    onChange={(e) => setCallbackWindow(e.target.value)}
                    aria-label="回电时段"
                    className="min-h-touch rounded-control border border-line-strong px-2 text-sm"
                  >
                    <option value="尽快">尽快</option>
                    <option value="今天下午">今天下午</option>
                    <option value="今天晚上">今天晚上</option>
                    <option value="明天上午">明天上午</option>
                  </select>
                </div>
                <button
                  type="button"
                  onClick={() => void sendCallback(selected.id)}
                  className="mt-1 min-h-touch rounded-control border border-line-strong px-3 text-sm transition-colors duration-[120ms] active:bg-surface-2"
                >
                  登记回电
                </button>
                {selected.callback ? (
                  <p className="mt-1 text-meta text-ink-600">
                    已登记：{selected.callback.window} · {selected.callback.phone.slice(0, 3)}****
                    {selected.callback.phone.slice(-4)}
                  </p>
                ) : null}
              </div>
            </>
          ) : null}

          {selected.messages.length > 0 ? (
            <div className="mt-3 border-t border-line pt-3">
              <p className="text-meta text-ink-600">留言记录</p>
              <ul className="mt-1 space-y-1 text-sm">
                {selected.messages.map((m, i) => (
                  <li key={`${m.at}-${i}`} className="rounded-card bg-canvas p-2">
                    <span className="text-meta text-ink-600">
                      {m.role === 'agent' ? '坐席' : '我'} · {time(m.at)}
                    </span>
                    <p>{m.content}</p>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {active && selected.status !== 'pending_confirm' ? (
            <details className="mt-3 border-t border-line pt-3">
              {/* 演示控件与正式操作分开：默认收起，避免被当成真实坐席动作 */}
              <summary className="inline-flex min-h-touch cursor-pointer items-center text-meta text-ink-600 transition-colors duration-[120ms] active:bg-surface-2">
                当前演示环境（模拟坐席动作）
              </summary>
              <div className="mt-2 flex flex-wrap gap-2">
                {selected.status === 'queued' ? (
                  <button
                    type="button"
                    onClick={() => void patch(selected.id, { action: 'advance', status: 'processing' }, '坐席已接起。')}
                    className="min-h-touch rounded-control border border-line-strong px-3 text-sm transition-colors duration-[120ms] active:bg-surface-2"
                  >
                    坐席接起
                  </button>
                ) : null}
                {selected.status === 'processing' ? (
                  <button
                    type="button"
                    onClick={() => void patch(selected.id, { action: 'advance', status: 'resolved' }, '服务单已解决。')}
                    className="min-h-touch rounded-control border border-line-strong px-3 text-sm transition-colors duration-[120ms] active:bg-surface-2"
                  >
                    标记已解决
                  </button>
                ) : null}
              </div>
            </details>
          ) : null}
        </section>
      ) : null}

      <p className="text-meta text-ink-600">
        非服务时段可留言、预约回电或查看自助材料；紧急情况请直接拨打 120。当前为演示环境，服务单状态与坐席操作为示例。
      </p>
    </main>
  )
}

export default function HandoffPage() {
  return (
    <Suspense fallback={<main className="p-6 text-sm text-ink-600">加载中…</main>}>
      <HandoffInner />
    </Suspense>
  )
}
