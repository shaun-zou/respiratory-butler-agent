/**
 * 判定留痕（T1-8）。
 *
 * 每次判定可查到：LB 档位、命中规则编号、声明列表、知识条目、
 * 提示词版本与规则版本（AC-01、AC-25、RK-06）。
 */

import type { Db } from '@/lib/db/client'
import { auditLogs } from '@/lib/db/schema'
import type { DisclaimerId, DispositionTier } from '@/lib/types'

export interface AuditRecord {
  messageId: number
  tier: DispositionTier
  hitRuleIds: string[]
  disclaimerIds: DisclaimerId[]
  kbIds: string[]
  promptVersion: string
  ruleVersion: string
  dataAsOf: Date | null
}

export function buildAuditRecord(input: {
  messageId: number
  tier: DispositionTier
  hitRuleIds: string[]
  disclaimerIds: DisclaimerId[]
  kbIds?: string[]
  promptVersion?: string
  ruleVersion: string
  dataAsOf?: Date | null
}): AuditRecord {
  return {
    messageId: input.messageId,
    tier: input.tier,
    hitRuleIds: [...input.hitRuleIds].sort(),
    disclaimerIds: [...input.disclaimerIds].sort(),
    kbIds: [...(input.kbIds ?? [])].sort(),
    promptVersion: input.promptVersion ?? 'v1',
    ruleVersion: input.ruleVersion,
    dataAsOf: input.dataAsOf ?? null,
  }
}

export async function writeAudit(db: Db, record: AuditRecord): Promise<void> {
  await db.insert(auditLogs).values({
    messageId: record.messageId,
    tier: record.tier,
    hitRuleIds: record.hitRuleIds,
    disclaimerIds: record.disclaimerIds,
    kbIds: record.kbIds,
    promptVersion: record.promptVersion,
    ruleVersion: record.ruleVersion,
    dataAsOf: record.dataAsOf,
  })
}
