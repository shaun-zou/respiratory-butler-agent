'use client'

/**
 * M2-2 FE-06 报告内追问下钻容器（FR-RPT-08 / M2 范围 S4）。
 *
 * 接线 `POST /api/reports/followup`（BE-06 契约）：
 * - 新问题：`followupId` + `question` + `sessionId` + `anchorReport` + 锚点（`metric` / `night`）；
 *   锚点取上一轮接口返回的 `anchor`（`anchor.path` 里的指标），不传 `action`；
 * - 候选动作：只传 `followupId` + `action`，`action` 原样来自接口候选卡，不自造动作类型；
 * - 同轮重试 / 刷新后再问同一句：`followupId` 由会话 + 报告位 + 问题确定性派生，
 *   服务端判为重放（`duplicate=true`），未解决轮数不推进；
 * - 错误态（400/403/404/500、网络失败）只给说明与可恢复出口，不产出任何回答文本；
 * - 不新增推送、不出现月报 / 30 天入口，周报位不渲染人群分位。
 *
 * 验收追溯见 docs/m2/fe-06-ac-trace.md。
 */

import { useCallback, useRef, useState } from 'react'
import { FollowupCard, type FollowupActionDone, type FollowupStatus } from '@/components/FollowupCard'
import {
  buildActionRequest,
  buildQuestionRequest,
  candidateActionLink,
  deriveClientFollowupId,
  followupErrorView,
  resolveFollowupSessionId,
  retryAvailable,
  type AnchorReportType,
  type FollowupAnchorView,
  type FollowupCandidateView,
  type FollowupErrorView,
  type FollowupResultView,
} from '@/lib/reports/followup-ui'
import { SLOW_LOAD_MS, isTimeoutError } from '@/lib/ui/fetch'

interface RoundRequest {
  question: string
  followupId: string
  anchor: FollowupAnchorView | null
}

interface SendResult {
  ok: boolean
  status: number
  data: (FollowupResultView & { reason?: string }) | null
}

/** 超时按弱网处理；HTTP 错误保留状态码与 reason，供错误视图分流 */
async function sendFollowup(body: Record<string, unknown>): Promise<SendResult> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), SLOW_LOAD_MS)
  try {
    const res = await fetch('/api/reports/followup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    })
    const data = (await res.json().catch(() => null)) as SendResult['data']
    return { ok: res.ok, status: res.status, data }
  } finally {
    clearTimeout(timer)
  }
}

export function ReportFollowup({ anchorReport = 'weekly' }: { anchorReport?: AnchorReportType }) {
  const [draft, setDraft] = useState('')
  const [status, setStatus] = useState<FollowupStatus>('idle')
  const [result, setResult] = useState<FollowupResultView | null>(null)
  const [error, setError] = useState<FollowupErrorView | null>(null)
  const [expanded, setExpanded] = useState(false)
  const [candidatePage, setCandidatePage] = useState(0)
  const [actionDone, setActionDone] = useState<FollowupActionDone | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  /** 会话标识只在事件处理器里取：服务端渲染阶段没有 sessionStorage */
  const sessionIdRef = useRef<string | null>(null)
  /**
   * 本次失败请求：重试只重发这一条（M2-2 收口 P2-1）。
   * 空白提交没有产生请求，必须清空，避免「重新提交」把上一轮问题再发一次。
   */
  const [pendingRetry, setPendingRetry] = useState<RoundRequest | null>(null)
  /** 上一轮候选动作：动作回填失败时「再记一次」用同一 action */
  const lastActionRef = useRef<FollowupCandidateView | null>(null)

  const sessionId = useCallback((): string => {
    if (sessionIdRef.current === null) {
      sessionIdRef.current = resolveFollowupSessionId(
        typeof window === 'undefined' ? undefined : window.sessionStorage,
      )
    }
    return sessionIdRef.current
  }, [])

  const request = useCallback(
    async (round: RoundRequest) => {
      setStatus('submitting')
      setError(null)
      setActionDone(null)
      setActionError(null)
      try {
        const res = await sendFollowup(
          buildQuestionRequest({
            sessionId: sessionId(),
            followupId: round.followupId,
            question: round.question,
            anchorReport,
            anchor: round.anchor,
          }),
        )
        if (!res.ok) {
          setResult(null)
          setError(followupErrorView({ status: res.status, reason: res.data?.reason ?? null }))
          setStatus('error')
          setPendingRetry(round)
          return
        }
        setResult(res.data)
        setExpanded(false)
        setCandidatePage(0)
        setStatus('ready')
        setPendingRetry(null)
      } catch (e) {
        setResult(null)
        setError(
          isTimeoutError(e)
            ? followupErrorView({ slow: true })
            : followupErrorView({ network: true }),
        )
        setStatus('error')
        setPendingRetry(round)
      }
    },
    [anchorReport, sessionId],
  )

  const submit = useCallback(() => {
    const question = draft.trim()
    if (question === '') {
      // 空问题本地拦下：不产生请求，也不计入未解决轮数；
      // 同时清掉待重试请求，避免「重新提交」误发上一轮的问题。
      setPendingRetry(null)
      setResult(null)
      setError(followupErrorView({ status: 400, reason: 'invalid_question' }))
      setStatus('error')
      return
    }
    const round: RoundRequest = {
      question,
      followupId: deriveClientFollowupId({
        sessionId: sessionId(),
        anchorReport,
        question,
      }),
      anchor: result?.anchor ?? null,
    }
    void request(round)
  }, [anchorReport, draft, request, result, sessionId])

  const retry = useCallback(() => {
    // 只重发本次失败的请求；没有待重试请求时按钮不显示，这里也不兜底发旧问题
    if (pendingRetry === null) return
    void request(pendingRetry)
  }, [pendingRetry, request])

  const runAction = useCallback(
    async (candidate: FollowupCandidateView) => {
      if (!result) return
      lastActionRef.current = candidate
      setActionError(null)
      setActionDone(null)
      try {
        const res = await sendFollowup(
          buildActionRequest({
            sessionId: sessionId(),
            followupId: result.followupId,
            action: candidate.action,
          }),
        )
        if (!res.ok) {
          setActionError(followupErrorView({ status: res.status, reason: res.data?.reason ?? null }).text)
          return
        }
        const link = candidateActionLink(candidate)
        setActionDone({ candidateLabel: candidate.label, linkLabel: link.label, href: link.href })
      } catch (e) {
        setActionError(
          isTimeoutError(e)
            ? followupErrorView({ slow: true }).text
            : followupErrorView({ network: true }).text,
        )
      }
    },
    [result, sessionId],
  )

  const retryAction = useCallback(() => {
    const candidate = lastActionRef.current
    if (candidate) void runAction(candidate)
  }, [runAction])

  return (
    <FollowupCard
      status={status}
      draft={draft}
      result={result}
      error={error}
      expanded={expanded}
      candidatePage={candidatePage}
      actionDone={actionDone}
      actionError={actionError}
      canRetry={retryAvailable(error, pendingRetry)}
      onDraftChange={setDraft}
      onSubmit={submit}
      onRetry={retry}
      onToggleExpand={() => setExpanded((v) => !v)}
      onPrevCandidates={() => setCandidatePage((p) => Math.max(0, p - 1))}
      onNextCandidates={() => setCandidatePage((p) => p + 1)}
      onCandidateAction={(candidate) => void runAction(candidate)}
      onRetryAction={retryAction}
    />
  )
}
