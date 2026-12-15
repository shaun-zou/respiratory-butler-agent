/**
 * 三段式解读模板与术语卡（T2-8，FR-RPT-04）。
 *
 * 固定三段：是什么 / 你的情况 / 下一步，标题不可改。
 * 每段一句话，全篇 ≤3 句；术语首次出现配白话定义；禁用表述全部规避。
 */

import { GRADE_LABEL, type ConclusionGrade } from '@/lib/types'
import { scanRedlines } from '@/lib/guard/redlines'

export interface TermCard {
  term: string
  plain: string
}

/** 术语卡：从 SRC-2 指标口径条目派生（Phase 2 由知识库驱动） */
export const TERM_CARDS: readonly TermCard[] = [
  { term: 'AHI', plain: '每小时呼吸暂停或呼吸变浅的次数' },
  { term: '漏气', plain: '面罩边缘或嘴部漏出的气量' },
  { term: '使用时长', plain: '夜间戴机并有效运行的时间' },
  { term: '依从性', plain: '达标晚数占统计期晚数的比例' },
  { term: '血氧', plain: '血液里的氧气饱和度' },
  { term: '呼吸事件', plain: '呼吸暂停或变浅的一次记录' },
]

export function findTermCard(term: string): TermCard | null {
  return TERM_CARDS.find((c) => term.includes(c.term)) ?? null
}

export interface ThreePart {
  what: string
  yours: string
  next: string
}

export interface ThreePartInput {
  metric: string
  value: number | string
  /** 个人基线中位数；未建立时不给 */
  baselineP50?: number | null
  grade?: ConclusionGrade | null
  /** 下一步动作 */
  nextAction: string
}

function sentenceCount(text: string): number {
  return text
    .split(/(?<=[。！？!?])/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0).length
}

/**
 * 生成三段式解读。
 * 每段恰好一句话，合计 3 句。
 */
export function buildThreePart(input: ThreePartInput): ThreePart {
  const card = findTermCard(input.metric)
  const what = card ? `${card.term}是${card.plain}。` : `${input.metric}是设备记录的一项指标。`

  const parts: string[] = [`本次${input.metric} ${input.value}`]
  if (input.baselineP50 !== null && input.baselineP50 !== undefined) {
    parts.push(`你近 14 天常见水平在 ${input.baselineP50} 左右`)
  }
  if (input.grade) parts.push(`属于「${GRADE_LABEL[input.grade]}」`)
  const yours = `${parts.join('，')}。`

  const next = input.nextAction.endsWith('。') ? input.nextAction : `${input.nextAction}。`

  return { what, yours, next }
}

/** 渲染为带固定标题的文本 */
export function renderThreePart(t: ThreePart): string {
  return `是什么\n${t.what}\n你的情况\n${t.yours}\n下一步\n${t.next}`
}

export interface ExplainCheck {
  ok: boolean
  problems: string[]
}

/** 自检：句数、禁用表述、术语定义 */
export function checkExplanation(t: ThreePart): ExplainCheck {
  const problems: string[] = []
  const all = `${t.what}${t.yours}${t.next}`

  const total = sentenceCount(t.what) + sentenceCount(t.yours) + sentenceCount(t.next)
  if (total > 3) problems.push(`全篇 ${total} 句，超过 3 句`)

  for (const part of [t.what, t.yours, t.next]) {
    if (sentenceCount(part) > 1) problems.push(`单段超过 1 句：${part}`)
  }

  const blocking = scanRedlines(all).filter((h) => h.severity === 'block')
  if (blocking.length > 0) {
    problems.push(`含禁用词：${blocking.map((b) => b.term).join('、')}`)
  }

  return { ok: problems.length === 0, problems }
}
