/**
 * PG-17 边界与拒答落点：是否留痕（FR-CHAT-06 副作用留痕 / AA-6，AR-19~24）。
 *
 * 留痕只记录规则、档位与版本，不含对话正文；页面据此展示「已留痕」。
 */

export interface RefusalTraceInput {
  scenario: string | null
  tier: string | null
  ruleIds: readonly string[]
  auditRecorded: boolean
}

export interface RefusalTrace {
  recorded: boolean
  ruleIds: string[]
  note: string | null
}

const TRACE_SCENARIOS = new Set(['AA-6', 'AA-7'])

export function refusalTrace(input: RefusalTraceInput): RefusalTrace {
  const isRefusal =
    TRACE_SCENARIOS.has(input.scenario ?? '') || input.tier === 'LB-3' || input.tier === 'LB-4'
  const recorded = isRefusal && input.auditRecorded
  return {
    recorded,
    ruleIds: recorded ? [...input.ruleIds] : [],
    note: recorded
      ? `本次已留痕：命中 ${input.ruleIds.join('、') || '边界规则'}，留痕只记录规则与档位，不含对话正文。`
      : null,
  }
}
