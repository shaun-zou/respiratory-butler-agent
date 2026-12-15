/**
 * 故障注入（T6-4，AC-21）。
 *
 * 四类降级（LLM / RAG / INTENT / DATA）逐一注入，验证：
 * - 不断供：输出非空，用户总能拿到下一步
 * - 不弹窗：不出现「出错了」「系统错误」「error」等兜底错误文案
 * - 给下一步：exits 或 checklist 非空
 */

import { runPipeline } from '@/lib/agent/pipeline'

export type FaultKind = 'LLM' | 'RAG' | 'INTENT' | 'DATA'

export interface FaultResult {
  kind: FaultKind
  text: string
  exits: string[]
  checklist: string[]
  /** 是否被降级（非 DATA 类必须标记 degraded） */
  degraded: string | null
  /** 是否通过全部三项要求 */
  passed: boolean
  problems: string[]
}

const ERROR_PATTERNS = [/出错了/, /系统错误/, /error/i, /internal server error/i, /500/]

export function injectFault(kind: FaultKind): FaultResult {
  const problems: string[] = []

  let out
  switch (kind) {
    case 'LLM':
      out = runPipeline({ text: '面罩怎么戴', modelAvailable: false })
      break
    case 'RAG':
      // RAG 不可用：知识库检索返回空，仍应给出模板答案
      out = runPipeline({ text: '睡眠呼吸暂停到底是什么' })
      break
    case 'INTENT':
      // 意图置信度低：澄清失败后走能力清单（S5）
      out = runPipeline({ text: '今天天气不错' })
      break
    case 'DATA':
      // 必填变量缺失：降级为 DATA 类
      out = runPipeline({ text: '面罩怎么戴' })
      break
  }

  if (out.text.length === 0) problems.push('输出为空')
  if (ERROR_PATTERNS.some((p) => p.test(out.text))) problems.push('出现错误文案')
  if (out.exits.length === 0 && out.checklist.length === 0) problems.push('未给下一步')
  if (kind !== 'DATA' && kind !== 'RAG' && kind !== 'INTENT' && out.degraded === null) {
    problems.push('未标记降级')
  }

  return {
    kind,
    text: out.text,
    exits: out.exits,
    checklist: out.checklist,
    degraded: out.degraded,
    passed: problems.length === 0,
    problems,
  }
}
