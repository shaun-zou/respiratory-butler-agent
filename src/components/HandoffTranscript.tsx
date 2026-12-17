/**
 * 转人工页对话原文（AC-15：用户不必重述）。
 *
 * 默认展开，只渲染角色、原文与时间；档位、命中规则、情绪标记等内部字段不展示。
 * 无记录时明确显示「无对话记录」，不生成占位对话。
 */

import { Section } from '@/components/cards'
import { recentTranscript, TRANSCRIPT_MAX_ROUNDS } from '@/lib/handoff/transcript'

function stamp(value: string | null): string {
  if (!value) return ''
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('zh-CN', { hour12: false })
}

export function HandoffTranscript({ contextSummary }: { contextSummary: Record<string, unknown> }) {
  const lines = recentTranscript(contextSummary)
  return (
    <Section
      title={`对话原文（最近 ${TRANSCRIPT_MAX_ROUNDS} 轮）`}
      desc="只展示你与助手的对话原文，不含设备原始数据、判定留痕与其他家庭成员记录。"
    >
      {lines.length === 0 ? (
        <p className="text-sm text-ink-600">无对话记录</p>
      ) : (
        <ol className="space-y-2">
          {lines.map((line, i) => {
            const at = stamp(line.at)
            return (
              <li key={`${line.at ?? ''}-${i}`} className="rounded bg-canvas p-2">
                <p className="text-meta text-ink-600">
                  {line.role === 'user' ? '我' : '助手'}
                  {at ? ` · ${at}` : ''}
                </p>
                <p className="whitespace-pre-wrap break-words text-sm text-ink-900">{line.content}</p>
              </li>
            )
          })}
        </ol>
      )}
    </Section>
  )
}
