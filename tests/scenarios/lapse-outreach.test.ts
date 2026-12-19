/**
 * AC-30：同一会话只发 1 条低打扰关切；已取消/已关闭也算「已触达」，不再二次劝说。
 *
 * 这里同时锁两层：
 * 1) 纯决策 lapseOutreachState 的 care/suppressed/reuse；
 * 2) 落库后的终态随访单仍会被 latestLapseTicket 选中（不因 isTerminal 被当成没发生）。
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { createDb, type Db } from '@/lib/db/client'
import { buildHandoffContext } from '@/lib/handoff/context'
import { cancelTicket, createDraft, listTickets } from '@/lib/handoff/store'
import { LAPSE_TICKET_TOPIC, lapseOutreachState } from '@/lib/scenarios/bb5-lapse'

function context() {
  return buildHandoffContext({
    sessionId: 's-ac30',
    trigger: 'rule',
    topic: LAPSE_TICKET_TOPIC,
    messages: [],
    nights: [],
    tier: 'LB-2',
    hitRuleIds: ['AR-07'],
    disclaimerIds: ['SA-1', 'SA-3'],
    aiActions: ['已发送 1 条低打扰关切'],
    userRejections: [],
    emotionalFlag: false,
    plan: null,
    lapse: null,
  })
}

let db: Db
beforeEach(async () => {
  ;({ db } = await createDb())
})

describe('AC-30 · 只发 1 条关切', () => {
  it('无随访单：首轮发关切，未抑制', () => {
    expect(lapseOutreachState({ hasTicket: false, demo: false })).toEqual({
      care: true,
      suppressed: false,
      reuse: false,
    })
  })

  it('已有随访单：无论状态都抑制，只复用', () => {
    expect(lapseOutreachState({ hasTicket: true, demo: false })).toEqual({
      care: false,
      suppressed: true,
      reuse: true,
    })
  })

  it('演示预览可重复看卡片，但仍复用同一张单', () => {
    expect(lapseOutreachState({ hasTicket: true, demo: true })).toEqual({
      care: true,
      suppressed: false,
      reuse: true,
    })
  })

  it('用户取消后仍算已触达：终态随访单不被当作不存在', async () => {
    const { ticket } = await createDraft(db, {
      sessionId: 's-ac30',
      topic: LAPSE_TICKET_TOPIC,
      trigger: 'rule',
      priority: 'high',
      context: context(),
      at: new Date('2026-03-11T10:00:00Z'),
    })
    const cancelled = await cancelTicket(db, ticket.id, new Date('2026-03-11T10:05:00Z'))
    expect(cancelled.status).toBe('cancelled')

    const rows = await listTickets(db, 's-ac30')
    const latest = rows.find((r) => r.topic === LAPSE_TICKET_TOPIC) ?? null
    expect(latest?.status).toBe('cancelled')
    expect(lapseOutreachState({ hasTicket: latest !== null, demo: false })).toMatchObject({
      care: false,
      suppressed: true,
      reuse: true,
    })
  })

  it('扫描接口按「最近一张随访单」判断，不再只看未关闭单', () => {
    const route = readFileSync(
      join(process.cwd(), 'src/app/api/churn/scan/route.ts'),
      'utf8',
    )
    const fn = route.slice(route.indexOf('async function latestLapseTicket'), route.indexOf('function scanGate'))
    expect(fn).toContain('LAPSE_TICKET_TOPIC')
    expect(fn).not.toContain('isTerminal')
    expect(route).toContain('lapseOutreachState({ hasTicket: existing !== null, demo })')
  })
})
