/**
 * 复诊材料导出兜底（FR-CHR-04 / AC-31）。
 *
 * 导出或分享失败时必须生成客服工单，并给出替代路径（截图 / 原文复制）。
 * 工单仍为待确认草稿，不在用户不知情时提交（AC-29）。
 */

import type { Db } from '@/lib/db/client'
import { buildHandoffContext } from '@/lib/handoff/context'
import { createDraft, type StoredHandoff } from '@/lib/handoff/store'
import { isUntreated, type CopyCohort } from '@/lib/copy/visit-copy'

export const EXPORT_FAILURE_TOPIC = 'export_failure'

/** 导出失败后的替代路径 */
export const EXPORT_FALLBACK_PATHS = ['先截图保存当前页面', '复制材料原文，粘贴到备忘录或聊天窗口'] as const

export interface ExportFailureInput {
  sessionId: string
  reason?: string
  at?: Date
  /** PB-3 / 未知用「就诊材料」，PB-1/2 用「复诊材料」 */
  cohort?: CopyCohort
}

export interface ExportFailureResult {
  ticket: StoredHandoff
  merged: boolean
  fallback: string[]
  notice: string
}

export async function recordExportFailure(db: Db, input: ExportFailureInput): Promise<ExportFailureResult> {
  const at = input.at ?? new Date()
  const reason = input.reason?.trim() || '导出或分享失败'
  const material = isUntreated(input.cohort ?? 'unknown') ? '就诊材料' : '复诊材料'
  const context = buildHandoffContext({
    sessionId: input.sessionId,
    trigger: 'user',
    topic: EXPORT_FAILURE_TOPIC,
    messages: [],
    nights: [],
    device: null,
    tier: 'LB-1',
    hitRuleIds: [],
    disclaimerIds: ['SA-1'],
    aiActions: [`已尝试导出${material}`, '已提供截图与原文复制两条替代路径'],
    userRejections: [],
    emotionalFlag: false,
    plan: null,
  })

  const { ticket, merged } = await createDraft(db, {
    sessionId: input.sessionId,
    topic: EXPORT_FAILURE_TOPIC,
    trigger: 'user',
    priority: 'normal',
    context,
    userExpectation: `希望拿到可以分享给医生的${material}`,
    recommendedAction: `人工协助导出${material}（原因：${reason}）`,
    at,
  })

  return {
    ticket,
    merged,
    fallback: [...EXPORT_FALLBACK_PATHS],
    notice: merged
      ? `同类导出问题已并入人工服务单 ${ticket.id}，确认后才会提交；可先用截图或复制原文。`
      : `导出没成功。已生成人工服务单草稿 ${ticket.id}（确认后才会提交），可以先截图或复制原文，也可以转人工服务。`,
  }
}
