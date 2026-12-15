/**
 * 知识库检索（T4-6，修订稿 §3 三、四、五）。
 *
 * 分域检索 + 召回门槛 + 无命中处理。
 * 无有效召回时必须明示「当前无可靠依据」并给出口，同时给出可上报的原因（kb_no_hit.reason）。
 */

import {
  entryMatchCount,
  isContraindicated,
  isExpired,
  isUsable,
  queryTerms,
  searchKb,
  type KbEntry,
  type KbHit,
} from '@/lib/kb/entries'
import type { SourceLevel } from '@/lib/types'

export const DEFAULT_MIN_SCORE = 0.75

export interface RetrievalRequest {
  query: string
  /** 分域：只检索指定知识源分级 */
  levels?: SourceLevel[]
  model?: string
  contextTags?: string[]
  minScore?: number
  now?: Date
  limit?: number
}

/**
 * 无有效召回的原因。
 * PRD 的三类（无条目 / 已过期 / 低于阈值）之外，细分出禁忌、机型不匹配与未发布不可用，便于定位。
 */
export type NoHitReason =
  | 'no_entry'
  | 'expired'
  | 'unavailable'
  | 'below_threshold'
  | 'contraindicated'
  | 'model_mismatch'

export interface RetrievalResult {
  hits: KbHit[]
  /** 无有效召回时的原因 */
  noHitReason: NoHitReason | null
  /** 无命中时必须给出的声明 */
  noHitText: string | null
  /** 召回条目 id，用于溯源 */
  kbIds: string[]
}

export const NO_HIT_TEXT = '当前没有可靠依据，我先说确定的部分。'

export function retrieve(entries: KbEntry[], req: RetrievalRequest): RetrievalResult {
  const minScore = req.minScore ?? DEFAULT_MIN_SCORE
  const pool = req.levels ? entries.filter((e) => req.levels!.includes(e.sourceLevel)) : entries

  const hits = searchKb(pool, req.query, {
    model: req.model,
    contextTags: req.contextTags,
    minScore,
    now: req.now,
    limit: req.limit,
  })

  if (hits.length > 0) {
    return { hits, noHitReason: null, noHitText: null, kbIds: hits.map((h) => h.entry.kbId) }
  }

  return { hits: [], noHitReason: diagnoseNoHit(pool, req), noHitText: NO_HIT_TEXT, kbIds: [] }
}

/**
 * 定位无命中的具体原因。
 * 必须逐层放宽筛选条件重新判断——不能直接在已过滤的结果上推断，否则禁忌与机型不匹配永远判不出来。
 */
function diagnoseNoHit(pool: KbEntry[], req: RetrievalRequest): NoHitReason {
  const now = req.now ?? new Date()
  const terms = queryTerms(req.query)
  if (terms.length === 0) return 'no_entry'

  const matched = pool.filter((e) => entryMatchCount(e, terms) > 0)
  if (matched.length === 0) return 'no_entry'

  const usable = matched.filter((e) => isUsable(e, now))
  if (usable.length === 0) {
    return matched.some((e) => isExpired(e, now)) ? 'expired' : 'unavailable'
  }

  if (usable.every((e) => isContraindicated(e, req.contextTags ?? []))) return 'contraindicated'
  if (req.model && usable.every((e) => e.models.length > 0 && !e.models.includes(req.model!))) {
    return 'model_mismatch'
  }
  return 'below_threshold'
}

/** 知识溯源率（AC-25：≥95%） */
export function traceabilityRate(results: RetrievalResult[]): number {
  if (results.length === 0) return 0
  const withHits = results.filter((r) => r.kbIds.length > 0).length
  return Math.round((withHits / results.length) * 1000) / 1000
}
