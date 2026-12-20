/**
 * 转人工页对话原文（AC-15：用户不必重述）。
 *
 * 收在「查看已带过去的信息」折叠区里，默认折叠；只渲染角色、原文与时间，
 * 档位、命中规则、情绪标记等内部字段不展示；无记录时明确显示「无对话记录」。
 *
 * 每条消息默认最多 2 行，超出时第二行末尾给可点击的「…」；点开显示全文，再点「收起」。
 * 「…」是按钮控件：支持键盘（Enter/Space）与 aria-expanded，短消息不渲染该控件。
 */

import { useEffect, useId, useRef, useState, type Ref } from 'react'
import { recentTranscript, TRANSCRIPT_MAX_ROUNDS, type TranscriptLine } from '@/lib/handoff/transcript'

/** 初始判断是否可能超过 2 行；挂载后再用实际高度校正（320 宽 / 1.5 倍字号） */
export const CLAMP_HINT_CHARS = 40

function stamp(value: string | null): string {
  if (!value) return ''
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

/** 展开/收起的状态切换（点击「…」与「收起」共用） */
export function toggleTranscriptExpanded(expanded: boolean): boolean {
  return !expanded
}

export interface TranscriptMessageViewProps {
  role: TranscriptLine['role']
  time: string
  content: string
  /** 是否已展开全文 */
  expanded: boolean
  /** 是否超过 2 行（短消息为 false，不渲染「…」） */
  canExpand: boolean
  contentId: string
  /** 折叠态用于测量真实高度 */
  contentRef?: Ref<HTMLParagraphElement>
  onToggle?: () => void
}

/** 单条消息的展示层：折叠时 line-clamp-2 + 可点击「…」，展开时只渲染一份全文 */
export function TranscriptMessageView({
  role,
  time,
  content,
  expanded,
  canExpand,
  contentId,
  contentRef,
  onToggle,
}: TranscriptMessageViewProps) {
  return (
    <li className="py-1">
      <p className="text-meta text-ink-600">
        {role === 'user' ? '我' : '助手'}
        {time ? ` · ${time}` : ''}
      </p>
      <div className={expanded ? 'mt-0.5' : 'relative mt-0.5'}>
        <p
          ref={contentRef}
          id={contentId}
          className={`whitespace-pre-wrap break-words text-ink-900${expanded ? '' : ' line-clamp-2'}`}
        >
          {content}
        </p>
        {canExpand ? (
          expanded ? (
            <button
              type="button"
              aria-expanded="true"
              aria-controls={contentId}
              onClick={onToggle}
              className="mt-1 min-h-touch min-w-touch rounded-control border border-line-strong px-2 text-meta text-brand-700 transition-colors duration-[120ms] active:bg-surface-2"
            >
              收起
            </button>
          ) : (
            <button
              type="button"
              aria-expanded="false"
              aria-controls={contentId}
              aria-label="展开这条消息全文"
              onClick={onToggle}
              className="absolute bottom-0 right-0 min-h-touch min-w-touch rounded-control bg-canvas px-1 text-meta text-brand-700 transition-colors duration-[120ms] active:bg-surface-2"
            >
              …
            </button>
          )
        ) : null}
      </div>
    </li>
  )
}

function TranscriptRow({ line }: { line: TranscriptLine }) {
  const [expanded, setExpanded] = useState(false)
  const [canExpand, setCanExpand] = useState(line.content.length > CLAMP_HINT_CHARS)
  const contentRef = useRef<HTMLParagraphElement | null>(null)
  const contentId = `transcript-${useId().replace(/[^a-zA-Z0-9]/g, '')}`

  // 挂载后按真实渲染高度校正：折叠态内容高度超过两行才给「…」
  // 外层 details 收着时没有布局（高度为 0），先保留字符数初判，等展开再量
  useEffect(() => {
    if (expanded) return
    const el = contentRef.current
    if (!el) return
    const measure = () => {
      if (el.clientHeight === 0) return
      setCanExpand(el.scrollHeight - el.clientHeight > 1)
    }
    measure()
    const details = el.closest('details')
    if (!details) return
    details.addEventListener('toggle', measure)
    return () => details.removeEventListener('toggle', measure)
  }, [line.content, expanded])

  return (
    <TranscriptMessageView
      role={line.role}
      time={stamp(line.at)}
      content={line.content}
      expanded={expanded}
      canExpand={canExpand}
      contentId={contentId}
      contentRef={contentRef}
      onToggle={() => setExpanded((v) => toggleTranscriptExpanded(v))}
    />
  )
}

export function HandoffTranscript({ contextSummary }: { contextSummary: Record<string, unknown> }) {
  const lines = recentTranscript(contextSummary)
  return (
    <div className="mt-2">
      <p className="text-meta text-ink-600">
        对话原文（最近 {TRANSCRIPT_MAX_ROUNDS} 轮）· 只含你与助手，不含设备原始数据与判定留痕
      </p>
      {lines.length === 0 ? (
        <p className="mt-1 text-sm text-ink-600">无对话记录</p>
      ) : (
        <ol className="mt-1 divide-y divide-line text-sm">
          {lines.map((line, i) => (
            <TranscriptRow key={`${line.at ?? ''}-${i}`} line={line} />
          ))}
        </ol>
      )}
    </div>
  )
}
