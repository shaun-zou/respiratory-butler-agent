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
import { recentTranscript, transcriptRounds } from '@/lib/handoff/transcript'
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

  useEffect(() => {
    if (typeof window !== 'undefined') localStorage.setItem('resp-handoff-session', sessionId)
  }, [sessionId])

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch(`/api/handoff?sessionId=${encodeURIComponent(sessionId)}`)
      const d = await res.json()
      if (!res.ok) throw new Error(d.error ?? '加载失败')
      const list = (d.tickets ?? []) as TicketView[]
      setTickets(list)
      setService((d.serviceWindow ?? null) as ServiceWindowState | null)
      setSelectedId((id) => id ?? list[0]?.id ?? null)
      // 用户点「转人工」进入本页即生成可见草稿；仍需确认后才提交（AC-29）
      if (list.length === 0 && !initialTicketId && !autoCreated.current) {
        autoCreated.current = true
        await createDraft('user_request')
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : '加载失败')
    } finally {
      setLoading(false)
    }
  }, [sessionId])

  useEffect(() => {
    void load()
  }, [load])

  function replace(ticket: TicketView) {
    setTickets((list) => list.map((t) => (t.id === ticket.id ? ticket : t)))
  }

  async function patch(id: string, body: Record<string, unknown>, okText: string) {
    setError(null)
    const res = await fetch(`/api/handoff/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    const d = await res.json()
    if (!res.ok) {
      setError(typeof d.error === 'string' ? d.error : '操作失败')
      return
    }
    replace(d.ticket as TicketView)
    setNotice(okText)
  }

  async function createDraft(topic: string) {
    setError(null)
    const res = await fetch('/api/handoff', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId, topic, trigger: 'user', priority: 'normal' }),
    })
    const d = await res.json()
    if (!res.ok) {
      setError(typeof d.error === 'string' ? d.error : '创建失败')
      return
    }
    setTickets((list) => [d.ticket as TicketView, ...list])
    setSelectedId((d.ticket as TicketView).id)
    setNotice(d.notice)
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
  /** 横幅与原文区块共用同一份已落库记录，条数不会各说各话 */
  const transcript = recentTranscript(selected?.contextSummary ?? {})

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-4 px-4 py-6">
      <AppBar
        title={
          <>
            转人工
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
        工单草稿由助手预填，<strong>提交必须由你确认</strong>。草稿 24 小时未确认自动失效。
      </p>

      {service ? (
        <p
          className={`rounded border p-3 text-sm ${
            service.open
              ? 'border-line bg-canvas text-ink-600'
              : 'border-watch-700/50 bg-watch-50 text-watch-700'
          }`}
        >
          {service.label}：{service.notice}
        </p>
      ) : null}

      {fromChat ? (
        <p className="rounded border border-brand-700/40 bg-brand-50 p-3 text-sm text-brand-800">
          {transcript.length > 0
            ? `已从对话带入最近 ${transcriptRounds(transcript)} 轮原文与近 ${ctxNumber(
                selected?.contextSummary ?? {},
                'recentNights',
              )} 夜数据，你不需要重述。`
            : `已从对话带入近 ${ctxNumber(
                selected?.contextSummary ?? {},
                'recentNights',
              )} 夜数据；这次没有可展示的对话记录。`}
        </p>
      ) : null}

      {notice ? (
        <p className="rounded border border-good-700/40 bg-good-50 p-3 text-sm text-good-700">{notice}</p>
      ) : null}
      {error ? (
        <p className="rounded border border-action-700/40 bg-action-50 p-3 text-sm text-action-700">{error}</p>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => void createDraft('device_fault')}
          className="min-h-touch rounded border border-line-strong px-3 text-sm"
        >
          新建：设备故障
        </button>
        <button
          type="button"
          onClick={() => void createDraft('data_question')}
          className="min-h-touch rounded border border-line-strong px-3 text-sm"
        >
          新建：数据疑问
        </button>
        <button
          type="button"
          onClick={() => void load()}
          className="min-h-touch rounded border border-line-strong px-3 text-sm"
        >
          刷新状态
        </button>
      </div>

      {loading ? <p className="text-sm text-ink-600">加载中…</p> : null}

      {tickets.length === 0 && !loading ? (
        <StateBlock
          kind="empty"
          text="暂无工单草稿。可以先在对话里说「转人工」，或从上方新建。"
          action={{ label: '去对话说转人工', href: `/chat?sessionId=${encodeURIComponent(sessionId)}` }}
          secondaryAction={{ label: '新建设备故障草稿', onClick: () => void createDraft('device_fault') }}
        />
      ) : null}

      {tickets.length > 1 ? (
        <div className="flex flex-wrap gap-1 text-meta">
          {tickets.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSelectedId(t.id)}
              className={`rounded border px-2 py-1 ${
                t.id === selected?.id ? 'border-brand-700 text-ink-900' : 'border-line text-ink-500'
              }`}
            >
              {t.id} · {t.topicLabel}
            </button>
          ))}
        </div>
      ) : null}

      {selected ? (
        <section className="rounded-lg border border-line bg-surface p-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-sm font-medium">
                {selected.topicLabel}
                {selected.mergedCount > 0 ? (
                  <span className="ml-1 text-meta text-ink-600">已合并 {selected.mergedCount} 次</span>
                ) : null}
              </p>
              <p className="text-meta text-ink-600">
                工单 {selected.id} · {PRIORITY_TEXT[selected.priority] ?? selected.priority} ·{' '}
                {time(selected.createdAt)}
              </p>
            </div>
            <span className="rounded bg-surface-2 px-2 py-1 text-meta text-ink-700">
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
                当前排队较长，已为你保留工单，可先留言，我们 24 小时内回复。
              </div>
            ) : null}
            {selected.sla.urgentAlarm ? (
              <div className="text-action-700">紧急工单已触发安全告警，服务时段将优先处理。</div>
            ) : null}
            {selected.recommendedAction ? (
              <div className="flex justify-between gap-2">
                <dt>建议动作</dt>
                <dd className="text-right">{selected.recommendedAction}</dd>
              </div>
            ) : null}
          </dl>

          <HandoffTranscript contextSummary={selected.contextSummary} />

          <details className="mt-2 text-meta text-ink-600">
            <summary className="cursor-pointer">查看交接上下文（近 10 条 / 近 7 夜）</summary>
            <pre className="mt-1 whitespace-pre-wrap rounded bg-canvas p-2">
              {String(selected.contextSummary.readable ?? '暂无摘要')}
            </pre>
          </details>

          {selected.status === 'pending_confirm' ? (
            <div className="mt-3">
              {service && !service.canTransfer ? (
                <p className="rounded border border-watch-700/50 bg-watch-50 p-2 text-meta text-watch-700">
                  当前为非服务时段，只可留言或预约回电；下一个服务时段会有人跟进。紧急情况请拨打 120。
                </p>
              ) : (
                <button
                  type="button"
                  onClick={() => void patch(selected.id, { action: 'confirm' }, '已提交，进入人工队列。')}
                  className="min-h-touch w-full rounded bg-brand-700 px-3 text-sm text-white"
                >
                  确认并转接人工
                </button>
              )}
              <button
                type="button"
                onClick={() => void patch(selected.id, { action: 'cancel' }, '已取消。')}
                className="mt-2 min-h-touch w-full rounded border border-line-strong px-3 text-sm"
              >
                不用
              </button>
            </div>
          ) : null}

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
                  className="mt-1 min-h-[72px] w-full rounded border border-line-strong p-2 text-sm"
                  placeholder="例如：希望晚上 7 点后联系"
                />
                <button
                  type="button"
                  onClick={() => void sendMessage(selected.id)}
                  className="mt-1 min-h-touch rounded border border-line-strong px-3 text-sm"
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
                    className="min-w-0 flex-1 rounded border border-line-strong px-2 text-sm"
                    placeholder="11 位手机号"
                  />
                  <select
                    value={callbackWindow}
                    onChange={(e) => setCallbackWindow(e.target.value)}
                    className="rounded border border-line-strong px-2 text-sm"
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
                  className="mt-1 min-h-touch rounded border border-line-strong px-3 text-sm"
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
                  <li key={`${m.at}-${i}`} className="rounded bg-canvas p-2">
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
            <div className="mt-3 flex flex-wrap gap-2 border-t border-line pt-3">
              <span className="w-full text-meta text-ink-600">本机演示（模拟坐席动作）：</span>
              {selected.status === 'queued' ? (
                <button
                  type="button"
                  onClick={() => void patch(selected.id, { action: 'advance', status: 'processing' }, '坐席已接起。')}
                  className="min-h-touch rounded border border-line-strong px-3 text-sm"
                >
                  坐席接起
                </button>
              ) : null}
              {selected.status === 'processing' ? (
                <button
                  type="button"
                  onClick={() => void patch(selected.id, { action: 'advance', status: 'resolved' }, '工单已解决。')}
                  className="min-h-touch rounded border border-line-strong px-3 text-sm"
                >
                  标记已解决
                </button>
              ) : null}
            </div>
          ) : null}
        </section>
      ) : null}

      <p className="text-meta text-ink-600">
        非服务时段可留言或预约回电；紧急情况请直接拨打 120。本页为 Phase 1 本机演示，工单状态与坐席动作为占位。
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
