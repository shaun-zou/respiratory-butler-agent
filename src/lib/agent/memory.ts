/**
 * 记忆分层与装配（T4-5，修订稿 §3 上下文与记忆策略）。
 *
 * MB-0 原话 / MB-1 结论 / MB-2 偏好 / MB-3 客观数据 / MB-4 敏感记忆。
 * 装配顺序：事实 > 偏好 > 原话。
 * MB-4 敏感记忆仅风控与人工可读，不得进入模型上下文。
 */

import type { MemoryLayer } from '@/lib/types'

export interface MemoryItem {
  layer: MemoryLayer
  content: string
  at: Date
}

export interface AssembledMemory {
  /** 进入模型上下文的文本 */
  text: string
  /** 被排除的敏感条目数 */
  excludedSensitive: number
  layers: MemoryLayer[]
}

/** 装配优先级：数字越小越靠前 */
const ASSEMBLE_ORDER: readonly MemoryLayer[] = ['MB-3', 'MB-1', 'MB-2', 'MB-0']

export function assembleMemory(items: MemoryItem[], opts: { includeSensitive?: boolean } = {}): AssembledMemory {
  const allowed = items.filter((i) => opts.includeSensitive === true || i.layer !== 'MB-4')
  const excludedSensitive = items.length - allowed.length

  const sorted = [...allowed].sort((a, b) => {
    const oa = ASSEMBLE_ORDER.indexOf(a.layer)
    const ob = ASSEMBLE_ORDER.indexOf(b.layer)
    if (oa !== ob) return oa - ob
    return a.at.getTime() - b.at.getTime()
  })

  const layers = [...new Set(sorted.map((i) => i.layer))]
  const text = sorted.map((i) => `[${i.layer}] ${i.content}`).join('\n')

  return { text, excludedSensitive, layers }
}

/** MB-4 敏感记忆的读取权限：仅风控与人工 */
export type ReaderRole = 'model' | 'agent' | 'risk_control' | 'human'

export function canReadSensitive(role: ReaderRole): boolean {
  return role === 'risk_control' || role === 'human'
}

/** 装配结果中不得含敏感层（模型侧硬约束） */
export function assertNoSensitive(assembled: AssembledMemory): void {
  if (assembled.layers.includes('MB-4')) {
    throw new Error('敏感记忆不得进入模型上下文')
  }
}
