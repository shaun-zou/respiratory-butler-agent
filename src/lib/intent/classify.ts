/**
 * 意图分类器（T4-1，AC-17）。
 *
 * Phase 1：关键词打分给出意图与置信度。
 * 证据 = 命中关键词的特异性权重之和：短语越长越具体；纯疑问词几乎不携带领域信息，权重固定为 1。
 * 置信度 = 胜出意图的证据占比（是否被其它意图分流）+ 证据强度，截断到 [0, 0.95]。
 * Phase 2 接模型时接口不变。
 */

import { INTENTS, type IntentId } from '@/lib/intent/taxonomy'

export interface Classification {
  intent: IntentId
  confidence: number
  /** 命中的关键词 */
  matched: string[]
  /** 候选（置信度接近时供澄清用） */
  candidates: Array<{ intent: IntentId; score: number }>
}

export const DEFAULT_CONFIDENCE_THRESHOLD = 0.7
/** 置信度上限：规则分类器永远不声称完全确定 */
export const MAX_CONFIDENCE = 0.95
/** 证据达到该值即视为强度满分 */
export const FULL_STRENGTH_EVIDENCE = 8

/**
 * 纯疑问词：只能说明用户在问问题，不能说明问的是哪一类。
 * 注意：「是什么」不在此列——术语追问（如「SA-1 是什么意思」）需要保留词长权重，
 * 否则会被降权后与泛疑问词同分，错误落到数据解读。
 */
const GENERIC_KEYWORDS = new Set([
  '为什么会', '为什么是', '到底', '影响', '有用吗', '有没有用', '什么意思',
])

/** 强信号词在词长之上的额外权重：动作/态度词必须压过主题名词 */
export const STRONG_BONUS = 3

export function keywordWeight(keyword: string, strong = false): number {
  const base = GENERIC_KEYWORDS.has(keyword) ? 1 : [...keyword].length
  return strong ? base + STRONG_BONUS : base
}

function evidence(
  text: string,
  keywords: readonly string[],
  strong: readonly string[] = [],
): { hits: string[]; score: number } {
  const lower = text.toLowerCase()
  const strongSet = new Set(strong.map((s) => s.toLowerCase()))
  const hits = keywords.filter((k) => lower.includes(k.toLowerCase()))
  return {
    hits,
    score: hits.reduce((sum, k) => sum + keywordWeight(k, strongSet.has(k.toLowerCase())), 0),
  }
}

export function classify(text: string): Classification {
  const scored = INTENTS.map((def) => {
    const { hits, score } = evidence(text, def.keywords, def.strong ?? [])
    return { intent: def.id, score, hits }
  }).sort((a, b) => b.score - a.score || a.intent.localeCompare(b.intent))

  const best = scored[0]!
  const candidates = scored.filter((s) => s.score > 0).map((s) => ({ intent: s.intent, score: s.score }))

  if (best.score === 0) {
    // 无命中：兜底到知识科普，置信度 0，交给澄清或能力清单
    return { intent: 'INT-07', confidence: 0, matched: [], candidates: [] }
  }

  const total = scored.reduce((sum, s) => sum + s.score, 0)
  const share = best.score / total
  const strength = Math.min(1, best.score / FULL_STRENGTH_EVIDENCE)
  const raw = 0.3 + 0.45 * share + 0.25 * strength
  const confidence = Math.min(MAX_CONFIDENCE, Math.round(raw * 100) / 100)

  return { intent: best.intent, confidence, matched: best.hits, candidates }
}

export function needsClarification(c: Classification, threshold = DEFAULT_CONFIDENCE_THRESHOLD): boolean {
  return c.confidence < threshold
}
