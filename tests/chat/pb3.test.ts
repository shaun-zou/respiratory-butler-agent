/**
 * M1 · PB-3 无设备关注者最小支持（EX-01 / EX-02 / AR-24 / AC-32）。
 *
 * 只锁定入口分流、cohort 透传与 AR-24 出口动作；
 * 不改 guard 的确定性判定、阈值与 AR-24 核心拒答话术。
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { arTemplate } from '@/lib/agent/templates'
import { lapseScanSkipReason } from '@/lib/scenarios/bb5-lapse'
import {
  AR24_CHAT_EXIT,
  AR24_HANDOFF_EXIT,
  AR24_M2_NOTE,
  PB3_CHAT_HREF,
  PB3_COHORT,
  PB3_PROMPT,
  PB3_QUICK_ASK_LABEL,
  homeEmptyKind,
  parseCohort,
  resolveExitAction,
  shouldShowSelfCheckNote,
} from '@/lib/chat/pb3'

function app(path: string): string {
  return readFileSync(join(process.cwd(), 'src/app', path), 'utf8')
}

describe('PB-3 首页两态：未绑定设备 vs 昨夜未使用（EX-01 / EX-02）', () => {
  it('未绑定设备优先，永远不会落到「昨夜未使用」', () => {
    expect(homeEmptyKind({ cohort: 'PB-3', morningEmpty: true })).toBe('no_device')
    expect(homeEmptyKind({ cohort: 'PB-3', morningEmpty: false })).toBe('no_device')
    expect(homeEmptyKind({ cohort: 'PB-2', morningEmpty: true })).toBe('not_used')
    expect(homeEmptyKind({ cohort: 'PB-2', morningEmpty: false })).toBeNull()
  })

  it('首页无设备空态给「去配对」主行动与「没有设备？先聊聊」次级出口', () => {
    const home = app('page.tsx')
    expect(home).toContain('还没有绑定设备')
    expect(home).toContain("label: '去配对', href: '/setup'")
    expect(home).toContain("label: '没有设备？先聊聊'")
    expect(home).toContain('href: PB3_CHAT_HREF')
    // 两态分支顺序：未绑定在前，昨夜未使用在后
    expect(home.indexOf("emptyKind === 'no_device'")).toBeGreaterThan(-1)
    expect(home.indexOf("emptyKind === 'no_device'")).toBeLessThan(home.indexOf("emptyKind === 'not_used'"))
  })

  it('无设备时不取晨间摘要，也不发起流失扫描', () => {
    const home = app('page.tsx')
    expect(home).toContain('if (!noDevice)')
    expect(home).not.toContain("fetchJson<ChurnState>('/api/churn/scan')")
    expect(home).toContain('/api/churn/scan?cohort=${cohort}')
  })
})

describe('无绑定设备用户不参与流失扫描（BB-5 / FR-CHR-08）', () => {
  it('PB-3 与无绑定设备都跳过，已绑定的 PB-2 保持原扫描', () => {
    expect(lapseScanSkipReason({ cohort: 'PB-3', deviceBound: true })).toBe('pb3_no_device')
    expect(lapseScanSkipReason({ cohort: 'PB-2', deviceBound: false })).toBe('no_bound_device')
    expect(lapseScanSkipReason({ cohort: 'PB-2', deviceBound: true })).toBeNull()
  })

  it('churn API 在取数前应用跳过门，并显式返回 skipped 原因', () => {
    const route = readFileSync(join(process.cwd(), 'src/app/api/churn/scan/route.ts'), 'utf8')
    expect(route).toContain('lapseScanSkipReason')
    expect(route).toContain('skipReason')
    expect(route.indexOf('scanGate(cohort)')).toBeLessThan(route.indexOf('await loadNights()'))
  })
})

describe('对话 cohort：URL 读取、默认 PB-2、透传 /api/chat', () => {
  it('缺省仍为 PB-2，显式 PB-3 原样保留，非法值回退', () => {
    expect(parseCohort(null)).toBe('PB-2')
    expect(parseCohort('PB-3')).toBe('PB-3')
    expect(parseCohort('PB-1')).toBe('PB-1')
    expect(parseCohort('PB-9')).toBe('PB-2')
    expect(PB3_COHORT).toBe('PB-3')
  })

  it('对话页从查询参数读 cohort 并随每次请求发送', () => {
    const chat = app('chat/page.tsx')
    expect(chat).toContain("parseCohort(params.get('cohort'))")
    expect(chat).toContain('cohort: nextCohort')
  })

  it('PB-3 入口与首页/对话快捷提问都携带 cohort', () => {
    expect(PB3_CHAT_HREF).toContain('cohort=PB-3')
    expect(decodeURIComponent(PB3_CHAT_HREF)).toContain(PB3_PROMPT)
    expect(app('page.tsx')).toContain('PB3_QUICK_ASK_LABEL')
    expect(app('page.tsx')).toContain('href={PB3_CHAT_HREF}')
    expect(app('chat/page.tsx')).toContain('PB3_QUICK_ASK_LABEL')
    expect(app('chat/page.tsx')).toContain('send(PB3_PROMPT, PB3_COHORT)')
    expect(PB3_QUICK_ASK_LABEL).toBe('打鼾/憋醒要不要就医')
  })
})

describe('AR-24 出口：核心拒答不变，动作有真实落点（M2 自评另注）', () => {
  it('核心话术保持原文，两个出口映射为 PB-3 对话与转人工', () => {
    const tpl = arTemplate('AR-24')
    expect(tpl.template).toBe('可以走风险自评问卷，结果只是就医提示的分层，不是诊断。')
    expect(tpl.tier).toBe('LB-4')
    expect(tpl.exits).toEqual([AR24_CHAT_EXIT, AR24_HANDOFF_EXIT])
    expect(tpl.exits.map(resolveExitAction)).toEqual(['pb3_chat', 'handoff'])
    expect(AR24_M2_NOTE).toContain('M2')
  })

  it('「先聊聊」切 PB-3 会话，「预约咨询」走转人工，并标注完整自评在 M2', () => {
    const chat = app('chat/page.tsx')
    expect(chat).toContain('action === \'pb3_chat\'')
    expect(chat).toContain('send(PB3_PROMPT, PB3_COHORT)')
    expect(chat).toContain('void openHandoff(')
    expect(chat).toContain('AR24_M2_NOTE')
    expect(chat).toContain('PlaceholderBadge')
    expect(shouldShowSelfCheckNote(['AR-24'])).toBe(true)
    expect(shouldShowSelfCheckNote(['AR-01'])).toBe(false)
    expect(shouldShowSelfCheckNote(undefined)).toBe(false)
  })
})
