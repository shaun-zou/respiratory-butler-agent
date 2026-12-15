/**
 * 复诊材料导出兜底（FR-CHR-04 / AC-31）。
 *
 * 导出或分享失败时必须生成客服工单，并给出替代路径（截图 / 原文复制）。
 * 工单仍为待确认草稿，不在用户不知情时提交（AC-29）。
 */

import type { Db } from '@/lib/db/client'
import { buildHandoffContext } from '@/lib/handoff/context'
import { createDraft, type StoredHandoff } from '@/lib/handoff/store'

export const EXPORT_FAILURE_TOPIC = 'export_failure'

/** 导出失败后的替代路径 */
export const EXPORT_FALLBACK_PATHS = ['先截图保存当前页面', '复制材料原文，粘贴到备忘录或聊天窗口'] as const

export interface ExportFailureInput {
  sessionId: string
  reason?: string
  at?: Date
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
    aiActions: ['已尝试导出复诊材料', '已提供截图与原文复制两条替代路径'],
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
    userExpectation: '希望拿到可以分享给医生的复诊材料',
    recommendedAction: `人工协助导出复诊材料（原因：${reason}）`,
    at,
  })

  return {
    ticket,
    merged,
    fallback: [...EXPORT_FALLBACK_PATHS],
    notice: merged
      ? `同类导出问题已并入工单 ${ticket.id}，确认后才会提交；可先用截图或复制原文。`
      : `导出没有成功，已生成客服工单草稿 ${ticket.id}（确认后才会提交）；可先用截图或复制原文。`,
  }
}
