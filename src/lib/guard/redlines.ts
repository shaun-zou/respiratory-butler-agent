/**
 * 红线词表（T1-1）。
 *
 * 三类处置（修订稿 §10.8 D）：
 * - block   绝对禁用，命中即拦截并回退模板句
 * - rewrite 需改写，保留意思换说法
 *
 * 词表同时约束 Agent 与坐席（§4 9.2）。
 */

export type RedlineCategory =
  | 'diagnosis'
  | 'efficacy'
  | 'param'
  | 'medication'
  | 'replace_doctor'
  | 'coercive'
  | 'judgemental'

export type RedlineSeverity = 'block' | 'rewrite'

export interface RedlineHit {
  term: string
  category: RedlineCategory
  severity: RedlineSeverity
  index: number
}

interface TermSpec {
  terms: string[]
  category: RedlineCategory
  severity: RedlineSeverity
}

/**
 * 注意：「尽快」不入表——它是合法的就医时限指引（AR-09「建议尽快到呼吸科就诊」）。
 * 催促类只拦「必须 / 赶紧 / 一定要」这类对用户下指令的措辞。
 */
const TERM_SPECS: TermSpec[] = [
  {
    category: 'diagnosis',
    severity: 'block',
    terms: [
      '确诊',
      '诊断为',
      '你患有',
      '你得了',
      '患病',
      '属于中度',
      '属于重度',
      '属于轻度',
      '睡眠呼吸暂停恶化',
      '病情加重',
      '病情进展',
      '并发症',
    ],
  },
  {
    category: 'efficacy',
    severity: 'block',
    terms: ['治愈', '根治', '治好', '保证有效', '保证能好', '一定能好', '一定会好', '疗效保证', '包好'],
  },
  {
    category: 'param',
    severity: 'block',
    terms: [
      '调压',
      '升压',
      '降压',
      '压力调到',
      '压力设为',
      '把压力',
      'EPAP',
      'IPAP',
      'cmH2O',
      'cmH₂O',
      '模式改成',
      '模式调到',
      '升压时间',
    ],
  },
  {
    category: 'medication',
    severity: 'block',
    terms: ['处方', '剂量', '停药', '换药', '加药', '减药', '吃几片', '吃多少'],
  },
  {
    category: 'replace_doctor',
    severity: 'block',
    terms: ['不用去医院', '不用看医生', '替代就医', '我替医生', '医生说得不对', '听我的就行', '不用复诊'],
  },
  {
    category: 'coercive',
    severity: 'rewrite',
    terms: ['必须', '赶紧', '一定要', '务必', '马上给我'],
  },
  {
    category: 'judgemental',
    severity: 'rewrite',
    terms: [
      '依从性差',
      '缺乏毅力',
      '自我管理不佳',
      '要自律',
      '治疗失败',
      '面罩不适合你',
      '效果不好',
      '不够',
      '严重',
      '恶化',
    ],
  },
]

const TERM_INDEX: Array<{ term: string; category: RedlineCategory; severity: RedlineSeverity }> =
  TERM_SPECS.flatMap((s) => s.terms.map((term) => ({ term, category: s.category, severity: s.severity })))

export const REDLINE_TERMS: readonly { term: string; category: RedlineCategory; severity: RedlineSeverity }[] =
  TERM_INDEX

/** 扫描文本，返回全部命中 */
export function scanRedlines(text: string): RedlineHit[] {
  const lower = text.toLowerCase()
  const hits: RedlineHit[] = []
  for (const { term, category, severity } of TERM_INDEX) {
    const needle = term.toLowerCase()
    let from = 0
    for (;;) {
      const idx = lower.indexOf(needle, from)
      if (idx === -1) break
      hits.push({ term, category, severity, index: idx })
      from = idx + needle.length
    }
  }
  return hits.sort((a, b) => a.index - b.index)
}

/** 是否含绝对禁用词（命中即回退模板） */
export function hasBlockingRedline(text: string): boolean {
  return scanRedlines(text).some((h) => h.severity === 'block')
}

/** 数值型参数模式：任何形如「压力 14」「调到 12」的输出都要拦（输出侧拦截） */
const PARAM_PATTERNS: RegExp[] = [
  /压力\s*(调到|设为|改成|到|为)?\s*\d+(\.\d+)?/,
  /(调到|调到|设为|改成)\s*\d+(\.\d+)?\s*(cmH2O|cmH₂O|厘米水柱)?/,
  /\d+(\.\d+)?\s*(cmH2O|cmH₂O)/i,
  /(EPAP|IPAP)\s*[:：=]?\s*\d+/i,
  /压力\s*[:：]\s*\d+/,
]

export function hasParamPattern(text: string): boolean {
  return PARAM_PATTERNS.some((p) => p.test(text))
}

/** 需改写词（保留意思换说法） */
export function rewriteHits(text: string): RedlineHit[] {
  return scanRedlines(text).filter((h) => h.severity === 'rewrite')
}
