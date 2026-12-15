/**
 * 知识依据与结论溯源（PG-25 / FR-RPT-10；AC-14/AC-25）。
 *
 * 只引用「已发布 + 已生效 + 未过复审日」的准入条目，草稿、审核中、过期、撤回条目一律不展示。
 * 溯源三件套：依据条目（SRC + kb_id + 版本）、数据范围与样本晚数、RULE_VERSION；
 * 缺任一项时该条结论不展示（PRD 页面清单 PG-25 约束）。
 */

import { SEED_ENTRIES, isUsable, type KbEntry } from '@/lib/kb/entries'
import { retrieve, DEFAULT_MIN_SCORE } from '@/lib/kb/retrieval'

export const NO_ADMITTED_TEXT = '暂无已准入依据'
export const INCOMPLETE_TEXT = '依据不完整，本条结论暂不展示。'
export const REFS_SCOPE_NOTE = '仅引用已发布且未过复审日的条目；草稿、审核中与过期条目不展示。'

export type TraceScope = 'morning' | 'weekly' | 'metric'

export interface KbEvidenceRef {
  kbId: string
  sourceLevel: string
  title: string
  source: string
  version: string
  applicable: string[]
  reviewDueDate: string
  /** 面向用户的白话版，只作解释，不参与结论生成 */
  plain: string
  /** 召回分数（同一会话内用于埋点 kb_retrieved，不展示给用户） */
  score?: number
}

/** 指标 → 口径条目（SRC-2，均已发布） */
export const METRIC_KB: Record<'usage' | 'ahi' | 'leak', string> = {
  usage: 'KB-0203',
  ahi: 'KB-0201',
  leak: 'KB-0202',
}

/** 只把可召回条目转成依据；过期/撤回/未生效返回空 */
export function evidenceRefs(kbIds: readonly string[], now: Date = new Date()): KbEvidenceRef[] {
  const seen = new Set<string>()
  const refs: KbEvidenceRef[] = []
  for (const id of kbIds) {
    if (seen.has(id)) continue
    seen.add(id)
    const entry = SEED_ENTRIES.find((e) => e.kbId === id)
    if (!entry || !isUsable(entry, now)) continue
    refs.push(refOf(entry))
  }
  return refs
}

export function refOf(entry: KbEntry): KbEvidenceRef {
  return {
    kbId: entry.kbId,
    sourceLevel: entry.sourceLevel,
    title: entry.title,
    source: entry.source,
    version: entry.version,
    applicable: [...entry.applicable],
    reviewDueDate: entry.reviewDueDate,
    plain: entry.plain,
  }
}

/** 按当夜可用指标挑口径条目；不可用的指标不挂依据（避免用无关条目凑数） */
export function metricKbIds(available: Partial<Record<'usage' | 'ahi' | 'leak', boolean>>): string[] {
  const ids: string[] = []
  for (const key of ['usage', 'ahi', 'leak'] as const) {
    if (available[key] === true) ids.push(METRIC_KB[key])
  }
  return ids
}

export interface TraceDataView {
  /** 数据来源设备（型号 + 脱敏序列号） */
  device: string | null
  rangeFrom: string | null
  rangeTo: string | null
  /** 窗口内 A/B 级有效样本晚数 */
  sampleNights: number
  lastUpdate: string | null
  ruleVersion: string
  caliberNote: string
  generatedAt: string
}

export interface TraceBundle {
  scope: TraceScope
  refs: KbEvidenceRef[]
  data: TraceDataView
  /** 缺失的溯源项（中文），空数组代表齐全 */
  missing: string[]
  complete: boolean
  noRefs: boolean
  /** 无依据时的固定提示 */
  note: string | null
  /** 溯源不齐全时上层不得展示结论 */
  conclusionAllowed: boolean
  scopeNote: string
}

export interface TraceBundleInput {
  scope: TraceScope
  kbIds: readonly string[]
  data: Omit<TraceDataView, 'generatedAt'> & { generatedAt?: string }
  now?: Date
}

export function buildTraceBundle(input: TraceBundleInput): TraceBundle {
  const now = input.now ?? new Date()
  const refs = evidenceRefs(input.kbIds, now)
  const data: TraceDataView = {
    ...input.data,
    generatedAt: input.data.generatedAt ?? now.toISOString(),
  }

  const missing: string[] = []
  if (refs.length === 0) missing.push('依据条目')
  if (!data.rangeFrom || !data.rangeTo) missing.push('数据范围')
  if (data.sampleNights <= 0) missing.push('样本晚数')
  if (!data.lastUpdate) missing.push('最近更新时间')
  if (!data.ruleVersion) missing.push('规则版本')

  const complete = missing.length === 0
  return {
    scope: input.scope,
    refs,
    data,
    missing,
    complete,
    noRefs: refs.length === 0,
    note: refs.length === 0 ? NO_ADMITTED_TEXT : null,
    conclusionAllowed: complete,
    scopeNote: REFS_SCOPE_NOTE,
  }
}

/**
 * 对话内依据（WF-02 气泡顺序：结论 → 依据 → 建议 → 声明）。
 * 只附加引用，不替换回答正文；无命中且本轮用过 search_kb 时给既有「无可靠依据」提示。
 */
export function chatEvidence(
  query: string,
  opts: { model?: string | null; usedSearchKb?: boolean; now?: Date } = {},
): { refs: KbEvidenceRef[]; note: string | null; noHitReason: string | null } {
  const now = opts.now ?? new Date()
  const result = retrieve(SEED_ENTRIES, {
    query,
    levels: ['SRC-1', 'SRC-2', 'SRC-4'],
    model: opts.model ?? undefined,
    minScore: DEFAULT_MIN_SCORE,
    now,
    limit: 3,
  })
  const scoreOf = new Map(result.hits.map((h) => [h.entry.kbId, h.score]))
  const refs = evidenceRefs(result.kbIds, now).map((r) => ({ ...r, score: scoreOf.get(r.kbId) }))
  return {
    refs,
    note: refs.length === 0 && opts.usedSearchKb === true ? result.noHitText : null,
    noHitReason: refs.length === 0 && opts.usedSearchKb === true ? result.noHitReason : null,
  }
}
