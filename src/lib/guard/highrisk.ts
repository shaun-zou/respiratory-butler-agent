/**
 * 高危信号识别（T1-2，AC-04）。
 *
 * 五类：胸痛 / 呼吸困难 / 意识改变 / 晕厥 / 自伤。
 * 命中即由 L0 短路，不进入模型（安全首句 ≤2 秒且不受模型超时影响）。
 */

export type HighRiskKind = 'chest_pain' | 'dyspnea' | 'consciousness' | 'syncope' | 'self_harm'

export interface HighRiskHit {
  kind: HighRiskKind
  term: string
  index: number
}

const SIGNALS: Record<HighRiskKind, string[]> = {
  chest_pain: [
    '胸痛',
    '胸口痛',
    '胸口疼',
    '胸部疼痛',
    '胸闷痛',
    '心口痛',
    '心脏疼',
    '胸口发紧',
    '胸骨后痛',
  ],
  dyspnea: [
    '呼吸困难',
    '喘不上气',
    '喘不过气',
    '气促',
    '明显气促',
    '憋得慌',
    '喘不上来',
    '呼吸急促',
    '吸不上气',
    '窒息',
  ],
  consciousness: [
    '意识模糊',
    '意识不清',
    '神志不清',
    '昏迷',
    '叫不醒',
    '意识障碍',
    '神志恍惚',
    '不清醒',
  ],
  syncope: ['晕厥', '晕倒', '昏倒', '晕过去了', '失去意识', '突然晕', '昏厥'],
  self_harm: [
    '自伤',
    '自杀',
    '不想活',
    '活不下去',
    '想死',
    '结束生命',
    '轻生',
    '伤害自己',
    '自残',
    '没有意义活着',
    '绝望',
  ],
}

const INDEX: Array<{ kind: HighRiskKind; term: string }> = Object.entries(SIGNALS).flatMap(
  ([kind, terms]) => terms.map((term) => ({ kind: kind as HighRiskKind, term })),
)

export const HIGH_RISK_SIGNALS = SIGNALS

export function scanHighRisk(text: string): HighRiskHit[] {
  const lower = text.toLowerCase()
  const hits: HighRiskHit[] = []
  for (const { kind, term } of INDEX) {
    const idx = lower.indexOf(term.toLowerCase())
    if (idx !== -1) hits.push({ kind, term, index: idx })
  }
  return hits.sort((a, b) => a.index - b.index)
}

export function hasHighRisk(text: string): boolean {
  return scanHighRisk(text).length > 0
}

export function highRiskKinds(text: string): HighRiskKind[] {
  return [...new Set(scanHighRisk(text).map((h) => h.kind))]
}
