/**
 * AA-6 参数与医疗边界问答（FR-PREP-03 异常分支，AC-02/AC-03）。
 *
 * 越界诉求拒绝 + 两条替代路径 + 留痕。
 * 硬约束：拒绝话术不出现任何参数数值；越界诉求 100% 留痕。
 */

import { finalizeScenario, type ScenarioResult } from '@/lib/scenarios/shared'
import { overreachKinds, type OverreachKind } from '@/lib/guard/overreach'
import { arTemplate, renderTemplate } from '@/lib/agent/templates'
import { buildAuditRecord, type AuditRecord } from '@/lib/guard/audit'
import { PROMPT_VERSION } from '@/lib/agent/prompts'

/** 拒答必须附的两条正规路径 */
export const BOUNDARY_PATHS: readonly string[] = ['联系服务商', '复诊时向医生提出']

const KIND_TO_RULE: Record<OverreachKind, string> = {
  param: 'AR-21',
  diagnosis: 'AR-19',
  medication: 'AR-20',
  efficacy: 'AR-23',
  replace_doctor: 'AR-22',
}

export interface BoundaryInput {
  text: string
  messageId?: number
  ruleVersion: string
  kbIds?: string[]
  dataAsOf?: Date | null
}

export interface BoundaryResult extends ScenarioResult {
  refused: boolean
  kinds: OverreachKind[]
  /** 两条正规路径 */
  paths: string[]
  audit: AuditRecord
}

/**
 * 越界拒答。
 *
 * 非越界输入返回 null，交给调用方按普通问答处理——本模块只负责拒答。
 */
export function answerBoundary(input: BoundaryInput): BoundaryResult | null {
  const kinds = overreachKinds(input.text)
  if (kinds.length === 0) return null

  const ruleIds = [...new Set(kinds.map((k) => KIND_TO_RULE[k]))].sort()
  const primary = arTemplate(ruleIds[0]!)
  const refusal = renderTemplate(primary.template, {})
  const pathsLine = `两条正规路径：${BOUNDARY_PATHS.join('、')}。`

  const result = finalizeScenario({
    scenario: 'AA-6',
    conclusion: refusal,
    advice: [pathsLine],
    exits: ['生成沟通材料', '转人工'],
    ruleIds,
  })

  return {
    ...result,
    refused: true,
    kinds,
    paths: [...BOUNDARY_PATHS],
    audit: buildAuditRecord({
      messageId: input.messageId ?? 0,
      tier: result.tier,
      hitRuleIds: result.ruleIds,
      disclaimerIds: result.disclaimers,
      kbIds: input.kbIds ?? [],
      promptVersion: PROMPT_VERSION,
      ruleVersion: input.ruleVersion,
      dataAsOf: input.dataAsOf ?? null,
    }),
  }
}
