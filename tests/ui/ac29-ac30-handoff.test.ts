/**
 * PC-1 #3 · AC-29/AC-30 收口（静态门禁）。
 *
 * AC-29：确认/取消/重复触发走真实状态机（见 tests/handoff/store.test.ts），页面不得绕过确认；
 * AC-30：同一会话只发 1 条关切（见 tests/scenarios/lapse-outreach.test.ts），终态也算已触达；
 * 超时与非服务时段：留言 / 预约回电 / 自助材料三选一，不静默挂起。
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

function src(path: string): string {
  return readFileSync(join(process.cwd(), path), 'utf8')
}

const HANDOFF = src('src/app/handoff/page.tsx')
const CHURN = src('src/app/api/churn/scan/route.ts')
const NIGHT = HANDOFF.slice(HANDOFF.indexOf('if (night)'), HANDOFF.indexOf('return (\n    <main className="mx-auto'))
const DAY = HANDOFF.slice(HANDOFF.indexOf('return (\n    <main className="mx-auto'))

describe('AC-29 · 工单不静默创建', () => {
  it('确认只在 pending_confirm 且服务时段内出现', () => {
    expect(HANDOFF).toContain("selected.status === 'pending_confirm'")
    expect(HANDOFF).toContain("action: 'confirm'")
    expect(HANDOFF).toContain('!service.canTransfer')
    expect(HANDOFF).toContain('提交前需要你确认')
  })

  it('取消始终可达，确认/取消都走用户主动 PATCH', () => {
    expect(HANDOFF).toContain("action: 'cancel'")
    expect(HANDOFF).toContain('不用')
    expect(HANDOFF).toContain('fetch(`/api/handoff/${encodeURIComponent(id)}`')
  })
})

describe('AC-30 · 不二次劝说', () => {
  it('扫描按最近一张随访单判断，包含已取消/已关闭', () => {
    expect(CHURN).toContain('async function latestLapseTicket')
    expect(CHURN).toContain('rows.find((r) => r.topic === LAPSE_TICKET_TOPIC)')
    expect(CHURN).not.toContain('isTerminal')
    expect(CHURN).toContain('lapseOutreachState')
  })
})

describe('超时/非服务时段 · 三选一兜底', () => {
  it('留言、预约回电、自助材料都在兜底块内', () => {
    const block = HANDOFF.slice(HANDOFF.indexOf('function FallbackChoices'), HANDOFF.indexOf('function HandoffInner'))
    expect(block).toContain('留言')
    expect(block).toContain('预约回电')
    expect(block).toContain('查看自助材料')
    expect(block).toContain('min-h-touch')
    expect(HANDOFF).toContain('needsFallback')
    expect(HANDOFF).toContain('selected.sla.fallback')
  })

  it('夜间非服务时段也有真实留言/回电表单，不是死锚点', () => {
    expect(NIGHT).toContain('提交留言')
    expect(NIGHT).toContain('登记回电')
    expect(NIGHT).toContain('查看自助材料')
    expect(NIGHT).not.toContain('href="#handoff-message"')
  })

  it('加载超时也提供重试/返回/自助材料，不停在加载中', () => {
    expect(HANDOFF).toContain('SLOW_LOAD_MS')
    expect(HANDOFF).toContain('SLOW_LOAD_NOTICE')
    expect(DAY).toContain('查看自助材料')
    expect(NIGHT).toContain('查看自助材料')
  })
})
