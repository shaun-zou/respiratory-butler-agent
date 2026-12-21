/**
 * M2-2 FE-06 报告内追问下钻视图（FR-RPT-08 / M2 范围 S4）。
 *
 * 纯展示组件：只排版容器传入的状态，不发请求、不改口径、不做医学判断。
 * - 入口在报告侧（周报正文的对比基线之后、页脚之前），不新增推送、不出现月报 / 30 天入口；
 * - 回答首段 ≤120 字，其余按需展开；安全短路（L0 / SA-6）回答不截断；
 * - 候选动作卡单屏 ≤2 张，其余用「换一批建议」翻页，动作原样来自接口；
 * - 周报位不渲染人群分位：人群追问只显示服务端文案；
 * - 320 宽 + 1.5 倍字号靠 flex-wrap / min-w-0 / break-words 自适应，可点元素 ≥44pt（AC-20a）。
 *
 * 验收追溯见 docs/m2/fe-06-ac-trace.md。
 */

import Link from 'next/link'
import { Disclaimer } from '@/components/Disclaimer'
import { PlaceholderBadge } from '@/components/PlaceholderBadge'
import {
  answerParts,
  anchorLink,
  candidateScreen,
  outOfReportLink,
  type FollowupCandidateView,
  type FollowupErrorView,
  type FollowupResultView,
} from '@/lib/reports/followup-ui'

export type FollowupStatus = 'idle' | 'submitting' | 'ready' | 'error'

const BUTTON_PRIMARY =
  'inline-flex min-h-touch shrink-0 items-center rounded-control bg-brand-700 px-4 text-body-sm font-medium text-white transition-colors duration-[120ms] active:bg-brand-800 disabled:opacity-60'
const BUTTON_SECONDARY =
  'inline-flex min-h-touch items-center rounded-control border border-line-strong px-3 text-body-sm text-ink-700 transition-colors duration-[120ms] active:bg-surface-2'
const LINK_TEXT =
  'inline-flex min-h-touch items-center text-meta text-brand-700 underline transition-colors duration-[120ms] active:bg-surface-2'
/** 与正文段落的间距一起声明：避免用模板字符串拼接（全站按压态门禁按标识符识别动态 class） */
const LINK_TEXT_SPACED =
  'mt-1 inline-flex min-h-touch items-center text-meta text-brand-700 underline transition-colors duration-[120ms] active:bg-surface-2'

/** 候选动作回填成功后的落点：href 一律取接口返回的 candidate.path */
export interface FollowupActionDone {
  /** 接口返回的候选卡文案（原样回显） */
  candidateLabel: string
  /** 出口文案与落点（落点即 candidate.path） */
  linkLabel: string
  href: string
}

export interface FollowupCardProps {
  status: FollowupStatus
  draft: string
  result: FollowupResultView | null
  error: FollowupErrorView | null
  /** 回答完整解释是否展开 */
  expanded: boolean
  /** 候选卡当前分屏页码 */
  candidatePage: number
  /** 动作回填成功后的提示与落点 */
  actionDone: FollowupActionDone | null
  /** 动作回填失败（保留原回答，只提示这一步没记上） */
  actionError: string | null
  /** 是否有「本次失败请求」可重试（空白提交没有请求，按钮不显示） */
  canRetry: boolean
  onDraftChange: (value: string) => void
  onSubmit: () => void
  onRetry: () => void
  onToggleExpand: () => void
  onPrevCandidates: () => void
  onNextCandidates: () => void
  onCandidateAction: (candidate: FollowupCandidateView) => void
  onRetryAction: () => void
}

export function FollowupCard({
  status,
  draft,
  result,
  error,
  expanded,
  candidatePage,
  actionDone,
  actionError,
  canRetry,
  onDraftChange,
  onSubmit,
  onRetry,
  onToggleExpand,
  onPrevCandidates,
  onNextCandidates,
  onCandidateAction,
  onRetryAction,
}: FollowupCardProps) {
  const parts = result?.answer ? answerParts(result.answer) : null
  const screen = result ? candidateScreen(result.candidates, candidatePage) : null
  const anchor = result ? anchorLink(result) : null
  const outOfReport = result ? outOfReportLink(result) : null

  return (
    <section aria-label="报告内追问" className="rounded-card border border-line bg-surface p-4">
      <h2 className="text-heading text-ink-700">
        报告内追问
        <PlaceholderBadge />
      </h2>
      <p className="mt-1 break-words text-meta text-ink-600">
        就着这份报告问一句。回答只解释报告里的数据与口径，不会修改治疗方案或设备参数。
      </p>

      <form
        className="mt-2 flex flex-wrap gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          onSubmit()
        }}
      >
        <input
          type="text"
          value={draft}
          onChange={(event) => onDraftChange(event.target.value)}
          aria-label="在报告里追问"
          placeholder="例如：AHI 是什么意思"
          className="min-h-input min-w-0 flex-1 rounded-control border border-line-strong bg-surface px-3 text-body-sm text-ink-900"
        />
        <button type="submit" disabled={status === 'submitting'} className={BUTTON_PRIMARY}>
          {status === 'submitting' ? '正在读报告' : '问一句'}
        </button>
      </form>

      {status === 'error' && error ? (
        <div
          role="status"
          aria-live="polite"
          className="mt-3 rounded-card border border-watch-700/40 bg-watch-50 p-3 text-body-sm text-watch-700"
        >
          <p className="break-words font-medium">{error.title}</p>
          <p className="mt-1 break-words">{error.text}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {error.retryLabel && canRetry ? (
              <button type="button" onClick={onRetry} className={BUTTON_SECONDARY}>
                {error.retryLabel}
              </button>
            ) : null}
            <Link href={error.secondary.href} className={BUTTON_SECONDARY}>
              {error.secondary.label}
            </Link>
          </div>
        </div>
      ) : null}

      {status === 'ready' && result && result.answer && parts ? (
        <div className="mt-3 rounded-card border border-line bg-canvas p-3">
          {parts.before.map((line) => (
            <Disclaimer key={line} text={line} />
          ))}
          <p className="break-words text-body-sm text-ink-900">{parts.lead}</p>
          {parts.canExpand && expanded ? (
            <p className="mt-2 whitespace-pre-line break-words text-body-sm text-ink-700">{parts.rest}</p>
          ) : null}
          {parts.canExpand ? (
            <button type="button" onClick={onToggleExpand} className={LINK_TEXT_SPACED}>
              {expanded ? '收起完整解释' : '展开完整解释'}
            </button>
          ) : null}
          {parts.after.map((line) => (
            <Disclaimer key={line} text={line} />
          ))}

          {result.duplicate ? (
            <p role="status" aria-live="polite" className="mt-2 break-words text-meta text-ink-600">
              这一轮刚才已经问过：回答照常显示，未解决轮数不重复累计。
            </p>
          ) : null}
          {result.stale ? (
            <p className="mt-2 break-words text-meta text-ink-600">{result.stale.note}</p>
          ) : null}
          {result.evidence?.noHit ? (
            <p className="mt-2 break-words text-meta text-ink-600">
              这条暂时没有已准入的依据，我只按报告里的数值与口径说明。
            </p>
          ) : null}

          {anchor || outOfReport ? (
            <div className="mt-2 flex flex-wrap gap-2">
              {anchor ? (
                <Link href={anchor.href} className={BUTTON_SECONDARY}>
                  {anchor.label}
                </Link>
              ) : null}
              {outOfReport ? (
                <Link href={outOfReport.href} className={BUTTON_SECONDARY}>
                  {outOfReport.label}
                </Link>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {status === 'ready' && result && screen && screen.items.length > 0 ? (
        <div className="mt-3">
          <p role="status" aria-live="polite" className="break-words text-meta text-ink-600">
            连续 {result.unresolvedRounds} 轮没有对上，可以直接选一个下一步。
          </p>
          <ul className="mt-2 flex flex-wrap gap-2">
            {screen.items.map((candidate) => (
              <li key={`${candidate.action}-${candidate.path}`}>
                <button
                  type="button"
                  onClick={() => onCandidateAction(candidate)}
                  className={BUTTON_SECONDARY}
                >
                  {candidate.label}
                </button>
              </li>
            ))}
          </ul>
          {screen.hasPrev || screen.hasMore ? (
            <div className="flex flex-wrap gap-2">
              {screen.hasPrev ? (
                <button type="button" onClick={onPrevCandidates} className={LINK_TEXT}>
                  上一批建议
                </button>
              ) : null}
              {screen.hasMore ? (
                <button type="button" onClick={onNextCandidates} className={LINK_TEXT}>
                  换一批建议
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {actionError ? (
        <div
          role="status"
          aria-live="polite"
          className="mt-3 rounded-card border border-watch-700/40 bg-watch-50 p-3 text-body-sm text-watch-700"
        >
          <p className="break-words">{actionError}</p>
          <div className="mt-2">
            <button type="button" onClick={onRetryAction} className={BUTTON_SECONDARY}>
              再记一次
            </button>
          </div>
        </div>
      ) : null}

      {actionDone ? (
        <div role="status" aria-live="polite" className="mt-3 rounded-card border border-line bg-surface-2 p-3">
          <p className="break-words text-sm text-ink-900">已记下你要「{actionDone.candidateLabel}」。</p>
          <div className="mt-2">
            <Link href={actionDone.href} className={BUTTON_SECONDARY}>
              {actionDone.linkLabel}
            </Link>
          </div>
        </div>
      ) : null}
    </section>
  )
}
