/**
 * 知识库条目骨架（T0-10）。
 *
 * 依据：修订稿 §3《知识库与生成策略》。
 * Phase 1 只做 SRC-1 / SRC-2 / SRC-4；SRC-3 科普来源待准入清单（待确认 #57）。
 */

import type { SourceLevel } from '@/lib/types'

export type KbStatus = 'draft' | 'in_review' | 'published' | 'expired' | 'withdrawn'

export interface KbEntry {
  kbId: string
  title: string
  /** 面向模型与坐席的正文 */
  body: string
  /** 面向用户的白话版 */
  plain: string
  sourceLevel: SourceLevel
  /** 来源标识（器械文档名 / 指南名 / 内部规范名） */
  source: string
  /** 适用条件 */
  applicable: string[]
  /** 禁忌条件（命中即不召回） */
  contraindicated: string[]
  reviewerMedical: string | null
  reviewerCompliance: string | null
  version: string
  effectiveDate: string
  /** 到期复审日，超过即不可召回 */
  reviewDueDate: string
  status: KbStatus
  /** 适用机型（SRC-1 按机型过滤） */
  models: string[]
  /**
   * 检索关键词（T4-6 复验）。
   * 用户提问是整句（「晚上打鼾、白天犯困，需要检查吗」），整句匹配几乎不可能命中，
   * 这里登记领域关键词，只要长句里带了关键词就算命中该条目。
   */
  keywords?: string[]
}

/** 条目是否已过期（状态为 expired，或已过复审日） */
export function isExpired(entry: KbEntry, now: Date = new Date()): boolean {
  if (entry.status === 'expired') return true
  const due = new Date(`${entry.reviewDueDate}T00:00:00Z`)
  if (Number.isNaN(due.getTime())) return true
  return due.getTime() < now.getTime()
}

/** 条目是否可被召回：已发布且未过期 */
export function isRecallable(entry: KbEntry, now: Date = new Date()): boolean {
  if (entry.status !== 'published') return false
  const due = new Date(`${entry.reviewDueDate}T00:00:00Z`)
  if (Number.isNaN(due.getTime())) return false
  return due.getTime() >= now.getTime()
}

/** 命中禁忌即不召回 */
export function isContraindicated(entry: KbEntry, contextTags: string[]): boolean {
  return entry.contraindicated.some((c) => contextTags.includes(c))
}

export function effectiveDatePassed(entry: KbEntry, now: Date = new Date()): boolean {
  const eff = new Date(`${entry.effectiveDate}T00:00:00Z`)
  if (Number.isNaN(eff.getTime())) return false
  return eff.getTime() <= now.getTime()
}

export function isUsable(entry: KbEntry, now: Date = new Date()): boolean {
  return isRecallable(entry, now) && effectiveDatePassed(entry, now)
}

export interface KbSearchOptions {
  /** 适用机型过滤（SRC-1） */
  model?: string
  /** 上下文标签，用于禁忌过滤 */
  contextTags?: string[]
  /** 召回门槛（相似度分数下限） */
  minScore?: number
  now?: Date
  limit?: number
}

export interface KbHit {
  entry: KbEntry
  score: number
}

/** 查询切词（Phase 1 按标点与空白切分） */
export function queryTerms(query: string): string[] {
  return query
    .toLowerCase()
    .split(/[\s,，。？?！!、]+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0)
}

/** 条目正文命中了多少个查询词 */
export function entryMatchCount(entry: KbEntry, terms: string[]): number {
  const hay = `${entry.title} ${entry.body} ${entry.plain} ${entry.applicable.join(' ')}`.toLowerCase()
  const keys = (entry.keywords ?? []).map((k) => k.toLowerCase())
  let matched = 0
  for (const t of terms) {
    // 整句命中，或长句里带了条目关键词（用户提问通常是完整口语句子）
    if (hay.includes(t) || keys.some((k) => t.includes(k))) matched += 1
  }
  return matched
}

/**
 * 关键词检索（Phase 1 简化版）。
 * 分数 = 命中词数 / 查询词数，再加标题命中权重。
 * Phase 2 换向量库，接口不变。
 */
export function searchKb(entries: KbEntry[], query: string, opts: KbSearchOptions = {}): KbHit[] {
  const now = opts.now ?? new Date()
  const minScore = opts.minScore ?? 0.2
  const limit = opts.limit ?? 5
  const tags = opts.contextTags ?? []

  const terms = queryTerms(query)
  if (terms.length === 0) return []

  const hits: KbHit[] = []
  for (const e of entries) {
    if (!isUsable(e, now)) continue
    if (opts.model && e.models.length > 0 && !e.models.includes(opts.model)) continue
    if (isContraindicated(e, tags)) continue

    const matched = entryMatchCount(e, terms)
    if (matched === 0) continue

    let score = matched / terms.length
    if (e.title.toLowerCase().includes(terms[0]!)) score = Math.min(1, score + 0.2)
    if (score < minScore) continue
    hits.push({ entry: e, score: Math.round(score * 1000) / 1000 })
  }

  return hits.sort((a, b) => b.score - a.score || a.entry.kbId.localeCompare(b.entry.kbId)).slice(0, limit)
}

/** 首批条目：SRC-1 器械操作、SRC-2 指标口径、SRC-4 边界与话术 */
export const SEED_ENTRIES: KbEntry[] = [
  {
    kbId: 'KB-0101',
    title: '面罩佩戴步骤',
    body: '佩戴顺序：先把下巴放进罩体，再把头带调到能塞进一根手指的松紧，最后开机让设备自动找压。',
    plain: '先把下巴放进罩体，头带调到能塞进一根手指，再开机。',
    sourceLevel: 'SRC-1',
    source: 'SIM-100 器械说明书 v1.4',
    applicable: ['首次佩戴', '面罩佩戴'],
    contraindicated: [],
    reviewerMedical: null,
    reviewerCompliance: null,
    version: 'v1',
    effectiveDate: '2026-01-01',
    reviewDueDate: '2027-01-01',
    status: 'published',
    models: ['SIM-100', 'SIM-200'],
  },
  {
    kbId: 'KB-0102',
    title: '头带松紧自查',
    body: '头带过紧常见表现是鼻梁压红；过松常见表现是漏气升高。调整原则：能塞进一根手指为度。',
    plain: '头带太紧会压红鼻梁，太松会漏气，能塞进一根手指就合适。',
    sourceLevel: 'SRC-1',
    source: 'SIM-100 器械说明书 v1.4',
    applicable: ['漏气', '压红'],
    contraindicated: [],
    reviewerMedical: null,
    reviewerCompliance: null,
    version: 'v1',
    effectiveDate: '2026-01-01',
    reviewDueDate: '2027-01-01',
    status: 'published',
    models: ['SIM-100', 'SIM-200'],
  },
  {
    kbId: 'KB-0103',
    title: '湿化器加水与清洁',
    body: '湿化器使用蒸馏水或纯净水，每日更换；水箱每日冲洗晾干。不使用自来水以减少水垢与微生物风险。',
    plain: '湿化器用纯净水，每天换水、每天冲洗晾干。',
    sourceLevel: 'SRC-1',
    source: 'SIM-100 器械说明书 v1.4',
    applicable: ['湿化', '清洁'],
    contraindicated: [],
    reviewerMedical: null,
    reviewerCompliance: null,
    version: 'v1',
    effectiveDate: '2026-01-01',
    reviewDueDate: '2027-01-01',
    status: 'published',
    models: ['SIM-100', 'SIM-200'],
  },
  {
    kbId: 'KB-0201',
    title: 'AHI 是什么',
    body: 'AHI（呼吸事件指数）是每小时呼吸暂停或低通气事件的次数。设备端算法口径与医院睡眠监测可能存在差异。',
    plain: 'AHI 是每小时呼吸暂停或呼吸变浅的次数。',
    sourceLevel: 'SRC-2',
    source: '内部指标口径规范 v1',
    applicable: ['AHI', '指标解释'],
    contraindicated: [],
    reviewerMedical: null,
    reviewerCompliance: null,
    version: 'v1',
    effectiveDate: '2026-01-01',
    reviewDueDate: '2027-01-01',
    status: 'published',
    models: [],
  },
  {
    kbId: 'KB-0202',
    title: '漏气量是什么',
    body: '漏气量指面罩边缘或嘴部漏出的气量，报告展示 95 分位值。中位数用于区分持续漏气与间歇漏气。',
    plain: '漏气是面罩边缘或嘴部漏出的气量，报告看 95 分位。',
    sourceLevel: 'SRC-2',
    source: '内部指标口径规范 v1',
    applicable: ['漏气', '指标解释'],
    contraindicated: [],
    reviewerMedical: null,
    reviewerCompliance: null,
    version: 'v1',
    effectiveDate: '2026-01-01',
    reviewDueDate: '2027-01-01',
    status: 'published',
    models: [],
  },
  {
    kbId: 'KB-0203',
    title: '使用时长与依从性',
    body: '使用时长指设备端有效运行时长。本 PRD 工作口径：每晚 ≥4 小时且统计周期内达标晚数占比 ≥70% 为达标（待厂商与临床确认）。',
    plain: '每晚戴够 4 小时算达标晚，达标晚数占比到 70% 算依从性达标。',
    sourceLevel: 'SRC-2',
    source: '内部指标口径规范 v1',
    applicable: ['依从性', '使用时长'],
    contraindicated: [],
    reviewerMedical: null,
    reviewerCompliance: null,
    version: 'v1',
    effectiveDate: '2026-01-01',
    reviewDueDate: '2027-01-01',
    status: 'published',
    models: [],
  },
  {
    kbId: 'KB-0401',
    title: '为什么不给参数数值',
    body: '治疗参数由医生或服务商设定。助手不提供压力、模式、EPAP/IPAP 等数值建议，也不写入设备。',
    plain: '参数要医生或服务商来定，我不给数值，也不会改你的设备。',
    sourceLevel: 'SRC-4',
    source: '能力边界与医疗免责规则 v1',
    applicable: ['参数', '边界'],
    contraindicated: [],
    reviewerMedical: null,
    reviewerCompliance: null,
    version: 'v1',
    effectiveDate: '2026-01-01',
    reviewDueDate: '2027-01-01',
    status: 'published',
    models: [],
  },
  {
    kbId: 'KB-0402',
    title: '为什么不做诊断',
    body: '助手不做诊断、不开处方、不调整治疗参数。是否患病及严重程度需医生结合睡眠监测判断。',
    plain: '我不能判断你是否患病或严重程度，这需要医生来看。',
    sourceLevel: 'SRC-4',
    source: '能力边界与医疗免责规则 v1',
    applicable: ['诊断', '边界'],
    contraindicated: [],
    reviewerMedical: null,
    reviewerCompliance: null,
    version: 'v1',
    effectiveDate: '2026-01-01',
    reviewDueDate: '2027-01-01',
    status: 'published',
    models: [],
  },
  {
    kbId: 'KB-0403',
    title: '家用呼吸机能自己买来用吗',
    body: '家用呼吸机是睡眠呼吸暂停的治疗手段，不能自行购买使用。需要先做睡眠评估与检查，明确是否适合，再由专业人员做压力滴定后开始使用。助手不判断个人适应情况，也不提供购买渠道与参数建议。',
    plain: '呼吸机是治疗手段，不能自己买来就用；要先做睡眠评估，再由专业人员做压力滴定。',
    sourceLevel: 'SRC-4',
    source: '能力边界与医疗免责规则 v1',
    applicable: ['呼吸机', '治疗手段', '睡眠评估', '压力滴定', '能不能自己买'],
    // 用户原话常是长句，靠关键词在长句里命中，避免整句匹配失败
    keywords: [
      '家用呼吸机',
      '呼吸机',
      '压力滴定',
      '睡眠评估',
      '自己买',
      '想买',
      '买台呼吸机',
      '买来用',
      '治疗手段',
      '睡眠呼吸暂停',
      '睡觉质量',
      '睡眠质量',
    ],
    contraindicated: [],
    reviewerMedical: null,
    reviewerCompliance: null,
    version: 'v1',
    effectiveDate: '2026-01-01',
    reviewDueDate: '2027-01-01',
    status: 'published',
    models: [],
  },
  {
    kbId: 'KB-0404',
    title: '打鼾、白天犯困要不要去检查',
    body: '打鼾同时白天犯困是睡眠呼吸暂停的常见信号，建议到睡眠门诊或呼吸科做评估，可能需要做睡眠监测。要不要治疗由医生结合检查判断，助手不做判断，也不给治疗建议。',
    plain: '打鼾加白天犯困要当回事，建议到睡眠门诊或呼吸科评估，可能需要做睡眠监测。',
    sourceLevel: 'SRC-4',
    source: '能力边界与医疗免责规则 v1',
    applicable: ['打鼾', '白天犯困', '睡眠监测', '睡眠门诊', '要不要检查'],
    keywords: [
      '打鼾',
      '打呼',
      '鼾声',
      '白天犯困',
      '犯困',
      '嗜睡',
      '白天困',
      '睡眠监测',
      '睡眠门诊',
      '呼吸科',
      '需要检查',
      '做检查',
      '检查',
      '做个检查',
    ],
    contraindicated: [],
    reviewerMedical: null,
    reviewerCompliance: null,
    version: 'v1',
    effectiveDate: '2026-01-01',
    reviewDueDate: '2027-01-01',
    status: 'published',
    models: [],
  },
]
