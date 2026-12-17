/**
 * 转人工页对话原文（AC-15：用户不必重述）。
 *
 * 收在「查看已带过去的信息」折叠区里，默认折叠；只渲染角色、原文与时间，
 * 档位、命中规则、情绪标记等内部字段不展示；无记录时明确显示「无对话记录」。
 */

import { recentTranscript, TRANSCRIPT_MAX_ROUNDS } from '@/lib/handoff/transcript'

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
          {lines.map((line, i) => {
            const at = stamp(line.at)
            return (
              <li key={`${line.at ?? ''}-${i}`} className="flex gap-2 py-1">
                <span className="shrink-0 text-meta text-ink-600">
                  {line.role === 'user' ? '我' : '助手'}
                  {at ? ` · ${at}` : ''}
                </span>
                <span className="min-w-0 whitespace-pre-wrap break-words text-ink-900">{line.content}</span>
              </li>
            )
          })}
        </ol>
      )}
    </div>
  )
}
