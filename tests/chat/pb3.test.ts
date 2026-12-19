/**
 * M1 · PB-3 无设备关注者最小支持（EX-01 / EX-02 / AR-24 / AC-32）。
 *
 * 只锁定入口分流、cohort 透传与 AR-24 出口动作；
 * 不改 guard 的确定性判定、阈值与 AR-24 核心拒答话术。
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { AR24_UNTREATED_TEMPLATE, arTemplate } from '@/lib/agent/templates'
import { lapseScanSkipReason } from '@/lib/scenarios/bb5-lapse'
import {
  AR24_CHAT_EXIT,
  AR24_HANDOFF_EXIT,
  PB3_CHAT_HREF,
  PB3_COHORT,
  PB3_PROMPT,
  PB3_QUICK_ASK_HREF,
  PB3_QUICK_ASK_LABEL,
  PB3_QUICK_ASK_PROMPT,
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
    // 显式参数优先，缺省按 cookie / users.cohort 兜底（AC-33 跨页不丢）
    expect(chat).toContain('resolveCohortFallback({')
    expect(chat).toContain("param: params.get('cohort')")
    expect(chat).toContain('persisted: bootstrap.persistedCohort')
    expect(chat).toContain('cohort: nextCohort')
  })

  it('PB-3 入口卡只进对话不带问题；具体问题卡才带 ?q=', () => {
    // 入口卡（没有设备？先聊聊）：只进对话展示话题选择，不能自动发送
    expect(PB3_CHAT_HREF).toBe('/chat?cohort=PB-3')
    expect(PB3_CHAT_HREF).not.toContain('q=')
    expect(PB3_QUICK_ASK_HREF).toContain('cohort=PB-3')
    expect(decodeURIComponent(PB3_QUICK_ASK_HREF)).toContain(PB3_QUICK_ASK_PROMPT)
    expect(app('page.tsx')).toContain('PB3_QUICK_ASK_LABEL')
    expect(app('page.tsx')).toContain('href: PB3_CHAT_HREF')
    expect(app('page.tsx')).toContain('href={PB3_QUICK_ASK_HREF}')
    expect(app('chat/page.tsx')).toContain('PB3_QUICK_ASK_LABEL')
    expect(app('chat/page.tsx')).toContain('PB3_TOPICS.map')
    expect(app('chat/page.tsx')).toContain('send(t, PB3_COHORT)')
    expect(app('chat/page.tsx')).toContain('send(PB3_QUICK_ASK_LABEL, PB3_COHORT)')
    expect(PB3_QUICK_ASK_LABEL).toBe(PB3_QUICK_ASK_PROMPT)
  })
})

describe('AR-24 出口：拒答文案按 cohort 分支，动作保留真实落点', () => {
  it('PB-3 三条就诊问题、PB-1/2 三条复诊问题，自评说明后续版本提供', () => {
    const pb3 = arTemplate('AR-24', 'PB-3')
    expect(pb3.template).toBe(AR24_UNTREATED_TEMPLATE)
    expect(pb3.template).toContain('三条就诊时想问医生的问题')
    expect(pb3.template).not.toContain('复诊')
    expect(pb3.tier).toBe('LB-4')
    expect(pb3.exits).toEqual([AR24_CHAT_EXIT, AR24_HANDOFF_EXIT])
    expect(pb3.exits.map(resolveExitAction)).toEqual(['pb3_chat', 'handoff'])
    expect(pb3.template).toContain('完整自评问卷会在后续版本提供')

    const treated = arTemplate('AR-24', 'PB-2')
    expect(treated.template).toContain('三条复诊时想问医生的问题')
    expect(treated.template).toContain('完整自评问卷会在后续版本提供')
    expect(treated.template).not.toContain('M2')

    // 未知 cohort 按未就诊中性口径
    expect(arTemplate('AR-24', 'unknown').template).toBe(AR24_UNTREATED_TEMPLATE)
  })

  it('「先聊聊」切 PB-3 会话，「预约咨询」走转人工，入口照旧回首页', () => {
    const chat = app('chat/page.tsx')
    expect(chat).toContain('action === \'pb3_chat\'')
    expect(chat).toContain('send(PB3_PROMPT, PB3_COHORT)')
    expect(chat).toContain('void openHandoff(')
    expect(chat).toContain('shouldShowSelfCheckNote(t.ruleIds)')
    expect(chat).toContain('PlaceholderBadge')
    expect(chat).toContain('backHref="/"')
    expect(shouldShowSelfCheckNote(['AR-24'])).toBe(true)
    expect(shouldShowSelfCheckNote(['AR-01'])).toBe(false)
    expect(shouldShowSelfCheckNote(undefined)).toBe(false)
  })
})

describe('诊断类拒答 · AR-24 三条问题按 cohort 呈现', () => {
  it('PB-3 三条就诊问题，PB-2 三条复诊问题', async () => {
    const { answerBoundary } = await import('@/lib/scenarios/aa6-boundary')
    const pb3 = answerBoundary({ text: '我是不是得了睡眠呼吸暂停', ruleVersion: 'v1', cohort: 'PB-3' })!
    expect(pb3.text).toContain('三条就诊时想问医生的问题')
    expect(pb3.text).not.toContain('复诊')
    expect(pb3.exits).toEqual(['生成沟通材料', '转人工'])

    const pb2 = answerBoundary({ text: '我是不是得了睡眠呼吸暂停', ruleVersion: 'v1', cohort: 'PB-2' })!
    expect(pb2.text).toContain('三条复诊时想问医生的问题')
    expect(pb2.text).toContain('复诊时向医生提出')
  })
})
