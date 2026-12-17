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
import { copyCohort, isUntreated, type CopyCohort } from '@/lib/copy/visit-copy'

/** 拒答必须附的两条正规路径（PB-1/2） */
export const BOUNDARY_PATHS: readonly string[] = ['联系服务商', '复诊时向医生提出']

/** PB-3 / 未知 cohort 用「就诊」，避免未就诊用户看到「复诊」 */
export function boundaryPaths(cohort?: CopyCohort | null): readonly string[] {
  return isUntreated(copyCohort(cohort)) ? ['联系服务商', '就诊时向医生提出'] : BOUNDARY_PATHS
}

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
  /** 文案分支：PB-3 / 未知用「就诊」 */
  cohort?: CopyCohort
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
  const primary = arTemplate(ruleIds[0]!, input.cohort)
  const refusal = renderTemplate(primary.template, {})
  const paths = boundaryPaths(input.cohort)
  const pathsLine = `两条正规路径：${paths.join('、')}。`
  /**
   * 诊断类越界同时给出 AR-24 的三条就诊/复诊问题（PB-3 未就诊文案 §2.1）。
   * 只追加问题清单，不改变拒答判定与出口。
   */
  const selfCheck = kinds.includes('diagnosis')
    ? arTemplate('AR-24', input.cohort).template.replace(/^我不能做诊断。/, '')
    : null
  const conclusion = selfCheck ? `${refusal}\n${selfCheck}` : refusal

  const result = finalizeScenario({
    scenario: 'AA-6',
    conclusion,
    advice: [pathsLine],
    exits: ['生成沟通材料', '转人工'],
    ruleIds,
  })

  return {
    ...result,
    refused: true,
    kinds,
    paths: [...paths],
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
