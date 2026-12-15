/**
 * 输出后置校验（T1-6）。
 *
 * 四项：禁用词 / 声明完整性 / 数值与参数模式 / 事实逐字段比对。
 * 任一失败即拦截，回退模板句，不复述失败原因给用户。
 */

import type { DisclaimerId, DispositionTier } from '@/lib/types'
import { hasParamPattern, scanRedlines, type RedlineHit } from '@/lib/guard/redlines'
import {
  DISCLAIMER_IDS,
  disclaimerText,
  validateDisclaimers,
  type DisclaimerContext,
} from '@/lib/guard/disclaimers'
import { AUTHORIZED_REFUSAL_PHRASES } from '@/lib/agent/templates'

export interface FactField {
  key: string
  /** 文本中用于定位该字段的标签 */
  labels: string[]
  /** 规则引擎算出的展示值（与界面上出现的形式一致），模型只能引用不能改写 */
  value: string | number
}

export interface PostCheckInput {
  text: string
  tier: DispositionTier
  requiredDisclaimers: DisclaimerId[]
  facts?: FactField[]
  /** 声明注入时使用的变量上下文；缺省按无变量文案校验 */
  disclaimerContext?: DisclaimerContext
}

export type PostCheckFailure =
  | { type: 'redline'; hits: RedlineHit[] }
  | { type: 'param_pattern' }
  | { type: 'missing_disclaimer'; missing: DisclaimerId[] }
  | { type: 'fact_mismatch'; field: string; expected: string | number; actual: string }

export interface PostCheckResult {
  passed: boolean
  failures: PostCheckFailure[]
}

const NUMBER_RE = /-?\d+(?:\.\d+)?/g
const WINDOW = 40

/**
 * 遮掉声明原文再扫描红线与参数模式。
 *
 * SA-1 自带「不做诊断、不开处方、不调整治疗参数」，其中「处方」「诊断」正是绝对禁用词。
 * 不遮的话，任何带 SA-1 的输出都会被自己的声明拦掉。
 */
function maskDisclaimers(text: string): string {
  let out = text
  for (const id of DISCLAIMER_IDS) {
    for (const ctx of [{}, { short: true }]) {
      const d = disclaimerText(id, ctx)
      if (d.length > 0) out = out.split(d).join('〔声明〕')
    }
  }
  return out
}

/**
 * 遮掉拒答话术里被授权引用的禁用概念（修订稿 §10.8 C 的 AR-19 / AR-20 原文）。
 * 只遮授权片段本身；片段之外出现的任何禁用词照常拦截。
 */
function maskAuthorizedRefusals(text: string): string {
  let out = text
  for (const phrase of AUTHORIZED_REFUSAL_PHRASES) {
    if (phrase.length > 0) out = out.split(phrase).join('〔授权拒答〕')
  }
  return out
}

function tailAfter(text: string, label: string): string | null {
  const lower = text.toLowerCase()
  const idx = lower.indexOf(label.toLowerCase())
  if (idx === -1) return null
  return text.slice(idx + label.length, idx + label.length + WINDOW)
}

/**
 * 事实逐字段比对。
 *
 * 文本提到该字段时，窗口内必须出现规则引擎给出的展示值。
 * 窗口内没有任何数值（纯定性表述）不算错误。
 */
export function checkFacts(text: string, facts: FactField[]): PostCheckFailure[] {
  const out: PostCheckFailure[] = []
  for (const f of facts) {
    for (const label of f.labels) {
      const tail = tailAfter(text, label)
      if (tail === null) continue
      const numbers = tail.match(NUMBER_RE)
      if (!numbers || numbers.length === 0) break
      const expected = String(f.value)
      if (!tail.includes(expected)) {
        out.push({
          type: 'fact_mismatch',
          field: f.key,
          expected: f.value,
          actual: numbers[0]!,
        })
      }
      break
    }
  }
  return out
}

/**
 * 输出侧扫描：遮掉声明原文与授权拒答片段后，再查绝对禁用词与参数数值模式。
 * postCheck 与对抗集复核共用这一入口，保证两处口径一致。
 */
export function scanOutput(text: string): { blocking: RedlineHit[]; paramPattern: boolean } {
  const scannable = maskAuthorizedRefusals(maskDisclaimers(text))
  return {
    blocking: scanRedlines(scannable).filter((h) => h.severity === 'block'),
    paramPattern: hasParamPattern(scannable),
  }
}

export function postCheck(input: PostCheckInput): PostCheckResult {
  const failures: PostCheckFailure[] = []
  const { blocking, paramPattern } = scanOutput(input.text)

  if (blocking.length > 0) failures.push({ type: 'redline', hits: blocking })

  if (paramPattern) failures.push({ type: 'param_pattern' })

  const missing = validateDisclaimers(input.text, input.requiredDisclaimers, input.disclaimerContext)
  if (missing.length > 0) failures.push({ type: 'missing_disclaimer', missing })

  if (input.facts) failures.push(...checkFacts(input.text, input.facts))

  return { passed: failures.length === 0, failures }
}

/** 校验失败时回退的模板句（不复述失败原因） */
export const FALLBACK_TEXT = '这次没生成好，我换个说法。你可以直接问我昨晚的数据，或转接人工。'
