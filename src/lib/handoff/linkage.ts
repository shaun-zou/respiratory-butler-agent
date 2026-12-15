/**
 * 工单联动（FR-CHR-10，附加 2）。
 *
 * 命中转人工规则时带证据与已做动作生成工单。
 * 硬约束：与 HO（人机协同）共用同一队列——全系统只有这一个工单队列。
 */

import { isTerminal, mergeTicket, shouldMerge, transition, type Ticket } from '@/lib/handoff/ticket'
import type { HandoffContext } from '@/lib/handoff/context'
import type { TicketPriority } from '@/lib/types'

export interface RaiseInput {
  sessionId: string
  topic: string
  trigger: 'user' | 'rule' | 'ai'
  priority: TicketPriority
  context: HandoffContext
  at?: Date
}

export interface RaiseResult {
  ticket: Ticket
  /** 是否并入了既有工单（同一议题 7 天内） */
  merged: boolean
}

/** 工单队列：全系统唯一实例 */
export class TicketQueue {
  private tickets: Ticket[] = []
  private seq = 0

  list(): readonly Ticket[] {
    return this.tickets
  }

  /** 找到同议题且未终结的工单 */
  findOpen(topic: string, at: Date = new Date()): Ticket | null {
    const open = this.tickets.filter((t) => !isTerminal(t.status) && t.contextSummary.topic === topic)
    if (open.length === 0) return null
    const mergeable = open.find((t) => shouldMerge(t, { topic }, at))
    return mergeable ?? null
  }

  /**
   * 发起转人工。
   * 同议题 7 天内合并为同一工单（不新建）；否则新建草稿并进入待用户确认。
   * Agent 只预填，提交必须用户显式确认。
   */
  raise(input: RaiseInput): RaiseResult {
    const at = input.at ?? new Date()
    const existing = this.findOpen(input.topic, at)

    if (existing) {
      const merged = mergeTicket(existing)
      const updated: Ticket = {
        ...merged,
        // 证据以最新一次为准，命中规则与已做动作取并集
        contextSummary: {
          ...merged.contextSummary,
          ...this.summarize(input.context),
          hitRuleIds: union(merged.contextSummary.hitRuleIds, input.context.hitRuleIds),
          aiActions: union(merged.contextSummary.aiActions, input.context.aiActions),
          mergedAt: at.toISOString(),
        },
      }
      this.tickets = this.tickets.map((t) => (t.id === existing.id ? updated : t))
      return { ticket: updated, merged: true }
    }

    const draft: Ticket = {
      id: `T-${++this.seq}`,
      sessionId: input.sessionId,
      trigger: input.trigger,
      priority: input.priority,
      status: 'draft',
      contextSummary: { ...this.summarize(input.context), topic: input.topic },
      createdAt: at,
      confirmedAt: null,
      queuedAt: null,
      pickedUpAt: null,
      firstReplyAt: null,
      mergedCount: 0,
    }
    const pending = transition(draft, 'pending_confirm', at)
    this.tickets.push(pending)
    return { ticket: pending, merged: false }
  }

  private summarize(context: HandoffContext): Record<string, unknown> {
    return {
      tier: context.tier,
      hitRuleIds: [...context.hitRuleIds],
      disclaimerIds: [...context.disclaimerIds],
      recentMessages: context.recentMessages.map((m) => ({
        role: m.role,
        content: m.content,
        at: m.at.toISOString(),
      })),
      recentNights: context.recentNights.map((n) => ({ ...n })),
      device: context.device,
      aiActions: [...context.aiActions],
      userRejections: [...context.userRejections],
      readable: context.readable,
      /** Agent 退居旁路：接通后不插话（AC-15） */
      agentBypass: true,
    }
  }
}

function union(a: unknown, b: readonly string[]): string[] {
  const left = Array.isArray(a) ? (a as string[]) : []
  return [...new Set([...left, ...b])]
}

/** 全系统唯一工单队列：HO 转人工与 FR-CHR-10 工单联动都走这里 */
export const sharedTicketQueue = new TicketQueue()

export const TICKET_QUEUES: Readonly<Record<string, TicketQueue>> = { shared: sharedTicketQueue }
