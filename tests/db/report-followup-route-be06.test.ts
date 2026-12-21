/**
 * BE-06 · 报告内追问下钻接口（M2-2；FR-RPT-08 / S4）。
 *
 * 走真实路由 + 真实 PGlite，锁定四项链路：
 * 1) followup_action：追问当时 unknown；观测到动作回填 action_taken；新一轮开始把上一轮回填 no_action；
 * 2) 幂等：同一 followup_id（或同一问题派生 id）重复请求只落一条事件；
 * 3) device 归属：未登记 404、与显式 user 不符 403，不允许任意序列号查询；
 * 4) reportType 契约：数据本体恒为 weekly，surface 只表示追问位置。
 *
 * 另外锁定：追问可回到原指标、人群对比只走 user_ask（来源不可标注降级）、越界按 LB 兜底。
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getRuntimeDb } from '@/lib/db/runtime'
import { devices, trackingEvents } from '@/lib/db/schema'
import { resetAllFollowupSessions } from '@/lib/reports/followup-context'
import { FOLLOWUP_CANDIDATES } from '@/lib/reports/followup'
import { POPULATION_MIN_SAMPLE } from '@/lib/reports/comparison'

const dataDir = mkdtempSync(join(tmpdir(), 'pglite-be06-followup-'))
process.env.PGLITE_DIR = dataDir
process.env.DB_AUTO_SEED = '0'

interface FollowupResponse {
  empty: boolean
  followupId: string
  duplicate: boolean
  reportType: string
  reportTypeScope: string
  surfaceRole: string
  reportTypeNote: string
  surface: string
  anchorReport: string
  anchor: { metric: string | null; nightDate: string | null; path: string; anchorId: string | null } | null
  answer: {
    text: string
    tier: string
    ruleIds: string[]
    disclaimers: string[]
    exits: string[]
    shortCircuited: boolean
    postCheckPassed: boolean
  } | null
  evidence: { refs: Array<{ kbId: string }>; noHit: boolean } | null
  population: { status: string; available: boolean; minSample: number; items: Array<{ p25: number | null }> } | null
  comparison: { surface: string; reportType: string; reportTypeScope: string } | null
  outOfReport: { routed: boolean; path: string; reason: string } | null
  candidates: Array<{ label: string; action: string; path: string }>
  unresolvedRounds: number
  stale: { requestedNight: string | null; latestNight: string | null; note: string } | null
  tracking: {
    event: string | null
    written: number
    skipped: number
    failed: number
    backfilled: number
    followupAction: string | null
  }
}

let followupPost: (req: Request) => Promise<Response>

beforeAll(async () => {
  const route = await import('@/app/api/reports/followup/route')
  followupPost = route.POST as (req: Request) => Promise<Response>
})

afterAll(async () => {
  resetAllFollowupSessions()
  const { client } = await getRuntimeDb()
  await client.close()
  rmSync(dataDir, { recursive: true, force: true })
})

async function post(body: Record<string, unknown>): Promise<{ status: number; body: FollowupResponse }> {
  const res = await followupPost(
    new Request('http://localhost/api/reports/followup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  )
  return { status: res.status, body: (await res.json()) as FollowupResponse }
}

async function followupRows() {
  const { db } = await getRuntimeDb()
  return db.select().from(trackingEvents).where(eq(trackingEvents.eventName, 'rpt_insight_followup'))
}

describe('M2-2 BE-06 · 追问链路回到原指标', () => {
  it('指标追问：引用报告数据、口径与锚点，并落追问事件', async () => {
    resetAllFollowupSessions()
    const { status, body } = await post({
      question: 'AHI 是什么意思',
      sessionId: 's-chain',
      followupId: 'fu-chain-1',
    })
    expect(status).toBe(200)
    expect(body.empty).toBe(false)
    expect(body.answer?.text).toContain('AHI')
    expect(body.answer?.text).toContain('KB-0201')
    expect(body.answer?.postCheckPassed).toBe(true)
    expect(body.anchor).toMatchObject({ metric: 'ahi', path: '/reports/metric?m=ahi', anchorId: 'metric-ahi' })
    expect(body.tracking).toMatchObject({ event: 'rpt_insight_followup', written: 1, failed: 0 })

    const rows = await followupRows()
    const row = rows.find((r) => (r.props as { followup_id?: string }).followup_id === 'fu-chain-1')
    expect(row?.common).toMatchObject({ user_id: 'u-seed-1', session_id: 's-chain' })
    expect(row?.props).toMatchObject({
      followup_type: 'metric_drilldown',
      followup_action: 'unknown',
      anchor_report: 'weekly',
      anchor_metric: 'ahi',
      report_type: 'weekly',
      surface: 'user_ask',
    })
    // P2-7：指标追问的 quality 取当前值所在夜，能取则取，不再固定 null
    expect(['A', 'B', 'C', 'D']).toContain((row?.props as { quality?: string }).quality)
  })

  it('晨间摘要追问：anchorReport=morning，回答仍引用周报 14 晚口径', async () => {
    resetAllFollowupSessions()
    const { body } = await post({
      question: '使用时长怎么看',
      sessionId: 's-morning',
      anchorReport: 'morning',
      followupId: 'fu-morning-1',
    })
    expect(body.anchorReport).toBe('morning')
    expect(body.answer?.text).toContain('晨间摘要')
    expect(body.anchor?.metric).toBe('usage')
  })
})

describe('M2-2 BE-06 · 追问事件幂等', () => {
  it('同一 followup_id 重复请求：只落一条，第二次标记 duplicate', async () => {
    resetAllFollowupSessions()
    const req = { question: '漏气怎么看', sessionId: 's-idem-2', followupId: 'fu-idem-2' }
    const first = await post(req)
    const second = await post(req)
    expect(first.body.tracking.written).toBe(1)
    expect(second.body.duplicate).toBe(true)
    expect(second.body.tracking).toMatchObject({ written: 0, skipped: 1 })

    const rows = (await followupRows()).filter(
      (r) => (r.common as { session_id?: string }).session_id === 's-idem-2',
    )
    expect(rows).toHaveLength(1)
  })

  it('未显式传 followupId：同一会话同一问题派生同一幂等键，刷新不重复落事件', async () => {
    resetAllFollowupSessions()
    const req = { question: '使用时长怎么看', sessionId: 's-auto' }
    await post(req)
    const second = await post(req)
    expect(second.body.duplicate).toBe(true)

    const rows = (await followupRows()).filter(
      (r) => (r.common as { session_id?: string }).session_id === 's-auto',
    )
    expect(rows).toHaveLength(1)
  })
})

describe('M2-2 BE-06 · followup_action 回填（未产生 / 无法确定 / 已产生）', () => {
  it('追问当时 unknown；观测到动作回填 action_taken 并记录动作类型', async () => {
    resetAllFollowupSessions()
    await post({ question: 'AHI 是什么意思', sessionId: 's-act', followupId: 'fu-act-1' })
    let rows = (await followupRows()).filter(
      (r) => (r.common as { session_id?: string }).session_id === 's-act',
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]?.props).toMatchObject({ followup_action: 'unknown' })

    const action = await post({
      sessionId: 's-act',
      followupId: 'fu-act-1',
      action: 'open_metric',
    })
    expect(action.status).toBe(200)
    expect(action.body.tracking).toMatchObject({ followupAction: 'action_taken', backfilled: 1 })

    rows = (await followupRows()).filter(
      (r) => (r.common as { session_id?: string }).session_id === 's-act',
    )
    expect(rows[0]?.props).toMatchObject({
      followup_action: 'action_taken',
      followup_action_type: 'open_metric',
    })
  })

  it('同一会话开始新一轮：上一轮未产生动作显式回填 no_action', async () => {
    resetAllFollowupSessions()
    await post({ question: 'AHI 是什么意思', sessionId: 's-none', followupId: 'fu-none-1' })
    const next = await post({ question: '漏气怎么看', sessionId: 's-none', followupId: 'fu-none-2' })
    expect(next.body.tracking.backfilled).toBe(1)

    const rows = (await followupRows()).filter(
      (r) => (r.common as { session_id?: string }).session_id === 's-none',
    )
    const first = rows.find((r) => (r.props as { followup_id?: string }).followup_id === 'fu-none-1')
    const second = rows.find((r) => (r.props as { followup_id?: string }).followup_id === 'fu-none-2')
    expect(first?.props).toMatchObject({ followup_action: 'no_action' })
    expect(second?.props).toMatchObject({ followup_action: 'unknown' })
  })

  it('可回填 BE-03 用户主动追问产生的事件（跨接口同一 followup_id）', async () => {
    resetAllFollowupSessions()
    const comparison = await import('@/app/api/reports/weekly/comparison/route')
    const res = await (comparison.GET as (req: Request) => Promise<Response>)(
      new Request(
        'http://localhost/api/reports/weekly/comparison?surface=user_ask&session=s-cross&followup_id=fu-cross-1',
      ),
    )
    expect(res.status).toBe(200)
    const body = (await res.json()) as { followupId: string | null }
    expect(body.followupId).toBe('fu-cross-1')

    const action = await post({ sessionId: 's-cross', followupId: 'fu-cross-1', action: 'view_evidence' })
    expect(action.body.tracking).toMatchObject({ backfilled: 1, followupAction: 'action_taken' })

    const rows = (await followupRows()).filter(
      (r) => (r.common as { session_id?: string }).session_id === 's-cross',
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]?.props).toMatchObject({
      followup_action: 'action_taken',
      followup_action_type: 'view_evidence',
    })
  })
})

describe('M2-2 BE-06 · 设备归属校验', () => {
  it('未登记设备：404 device_not_found', async () => {
    const res = await followupPost(
      new Request('http://localhost/api/reports/followup', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ question: 'AHI 是什么', device: 'SIM-NOPE' }),
      }),
    )
    expect(res.status).toBe(404)
    const body = (await res.json()) as { reason: string }
    expect(body.reason).toBe('device_not_found')
  })

  it('设备不属于显式 user：403 device_not_owned', async () => {
    const { db } = await getRuntimeDb()
    await db.insert(devices).values({
      id: 'd-other-be06',
      userId: 'u-other',
      deviceSn: 'SIM-OTHER-06',
      model: 'SIM-100',
      firmware: '1.4.2',
      capabilities: { leak: true, spo2: true, position: true, pressure: true },
    })
    const res = await followupPost(
      new Request('http://localhost/api/reports/followup', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          question: 'AHI 是什么',
          device: 'SIM-OTHER-06',
          userId: 'u-seed-1',
        }),
      }),
    )
    expect(res.status).toBe(403)
    const body = (await res.json()) as { reason: string }
    expect(body.reason).toBe('device_not_owned')
  })

  it('同一序列号登记到多个归属人：拒绝查询，不按任一方放行', async () => {
    const { db } = await getRuntimeDb()
    await db.insert(devices).values([
      {
        id: 'd-conflict-a',
        userId: 'u-a',
        deviceSn: 'SIM-CONFLICT',
        model: 'SIM-100',
        firmware: '1.4.2',
        capabilities: { leak: true, spo2: true, position: true, pressure: true },
      },
      {
        id: 'd-conflict-b',
        userId: 'u-b',
        deviceSn: 'SIM-CONFLICT',
        model: 'SIM-100',
        firmware: '1.4.2',
        capabilities: { leak: true, spo2: true, position: true, pressure: true },
      },
    ])
    const res = await followupPost(
      new Request('http://localhost/api/reports/followup', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ question: 'AHI 是什么', device: 'SIM-CONFLICT' }),
      }),
    )
    expect(res.status).toBe(403)
    const body = (await res.json()) as { reason: string; detail: string }
    expect(body.reason).toBe('device_not_owned')
    expect(body.detail).toContain('冲突')
  })
})

describe('M2-2 BE-06 · 人群对比与越界兜底', () => {
  it('人群追问：只走 user_ask，来源不可标注降级，样本门槛 100 不变', async () => {
    resetAllFollowupSessions()
    const { body } = await post({
      question: '我和同龄人比怎么样',
      sessionId: 's-pop',
      followupId: 'fu-pop-1',
    })
    expect(body.comparison?.surface).toBe('user_ask')
    expect(body.population?.status).toBe('source_unavailable')
    expect(body.population?.available).toBe(false)
    expect(body.population?.minSample).toBe(POPULATION_MIN_SAMPLE)
    expect(body.population?.items.every((i) => i.p25 === null)).toBe(true)
    expect(body.answer?.text).toContain('暂无可靠人群参照')
  })

  it('诊断越界：LB-4 拒答，不因报告里有 AHI 就给结论', async () => {
    resetAllFollowupSessions()
    const { body } = await post({
      question: '我是不是得了睡眠呼吸暂停',
      sessionId: 's-boundary',
      followupId: 'fu-boundary-1',
    })
    expect(body.answer?.tier).toBe('LB-4')
    expect(body.answer?.disclaimers).toContain('SA-4')
    expect(body.answer?.text).toContain('不能判断')
    expect(body.outOfReport).toMatchObject({ routed: true, reason: 'boundary_intercepted' })
  })
})

describe('M2-2 BE-06 · reportType 契约与报告过期', () => {
  it('surface 恒为 user_ask；reportType 恒为 weekly，并显式标注语义', async () => {
    resetAllFollowupSessions()
    const { body } = await post({
      question: 'AHI 是什么意思',
      sessionId: 's-contract',
      anchorReport: 'morning',
      followupId: 'fu-contract-1',
    })
    expect(body.surface).toBe('user_ask')
    expect(body.reportType).toBe('weekly')
    expect(body.reportTypeScope).toBe('underlying_report')
    expect(body.surfaceRole).toBe('placement')
    expect(body.reportTypeNote).toContain('不表示对比出现位置')
  })

  it('>30 天报告：说明时效并按最新报告重取', async () => {
    resetAllFollowupSessions()
    const { body } = await post({
      question: 'AHI 是什么意思',
      sessionId: 's-stale',
      night: '2020-01-01',
      followupId: 'fu-stale-1',
    })
    expect(body.stale?.requestedNight).toBe('2020-01-01')
    expect(body.stale?.latestNight).toBeTruthy()
    expect(body.answer?.text).toContain('超过 30 天')
    // 锚点指向实际取用的最新夜，不能跳到不存在的 2020-01-01
    expect(body.anchor?.nightDate).toBe(body.stale?.latestNight)
    expect(body.anchor?.nightDate).not.toBe('2020-01-01')
    expect(body.anchor?.path).toBe('/reports/metric?m=ahi')
  })
})

describe('M2-2 BE-06 · 复核回归（同轮重放 / 动作绑定 / 空白问题）', () => {
  it('同一 followupId 连续重放 3 次：轮数不变、候选卡不因重放出现、返回原回答', async () => {
    resetAllFollowupSessions()
    const first = await post({ question: '今晚吃什么', sessionId: 's-replay', followupId: 'fu-replay-1' })
    expect(first.status).toBe(200)
    expect(first.body.unresolvedRounds).toBe(1)
    expect(first.body.candidates).toEqual([])
    expect(first.body.duplicate).toBe(false)

    for (let i = 0; i < 3; i += 1) {
      const replay = await post({ question: '今晚吃什么', sessionId: 's-replay', followupId: 'fu-replay-1' })
      expect(replay.status).toBe(200)
      expect(replay.body.duplicate).toBe(true)
      expect(replay.body.unresolvedRounds).toBe(1)
      expect(replay.body.candidates).toEqual([])
      expect(replay.body.answer?.text).toBe(first.body.answer?.text)
      expect(replay.body.tracking).toMatchObject({ written: 0, skipped: 1 })
    }

    // 新的一轮仍正常累计：第 2 轮未解决才给候选卡，证明重放没有把计数推高
    const second = await post({ question: '明天下雨吗', sessionId: 's-replay', followupId: 'fu-replay-2' })
    expect(second.body.unresolvedRounds).toBe(2)
    expect(second.body.candidates).toHaveLength(3)
    expect(second.body.candidates.map((c) => c.action)).toEqual(['view_trend', 'handoff', 'save_to_visit'])
    expect(second.body.candidates.every((c) => c.path.startsWith('/'))).toBe(true)
  })

  it('action 必须绑定已存在的 followupId：缺少 / 带新问题 / 不存在都拒绝', async () => {
    resetAllFollowupSessions()

    const missing = await post({ sessionId: 's-action', action: 'handoff' })
    expect(missing.status).toBe(400)
    expect((missing.body as unknown as { reason: string }).reason).toBe('action_requires_followup_id')

    const mixed = await post({
      sessionId: 's-action',
      question: 'AHI 是什么',
      followupId: 'fu-action-x',
      action: 'handoff',
    })
    expect(mixed.status).toBe(400)
    expect((mixed.body as unknown as { reason: string }).reason).toBe('action_with_question_unsupported')

    const notFound = await post({ sessionId: 's-action', followupId: 'fu-not-exist', action: 'handoff' })
    expect(notFound.status).toBe(404)
    expect((notFound.body as unknown as { reason: string }).reason).toBe('followup_not_found')
    expect((notFound.body as unknown as { tracking?: unknown }).tracking).toBeUndefined()

    const rows = await followupRows()
    expect(rows.some((r) => (r.props as { followup_id?: string }).followup_id === 'fu-not-exist')).toBe(false)
  })

  it('候选卡 action 原样回传均成功：view_trend / handoff / save_to_visit 不被 400 拒绝', async () => {
    for (const candidate of FOLLOWUP_CANDIDATES) {
      resetAllFollowupSessions()
      const sessionId = `s-candidate-${candidate.action}`
      const followupId = `fu-candidate-${candidate.action}`
      const round = await post({ question: '今晚吃什么', sessionId, followupId })
      expect(round.status).toBe(200)

      const res = await post({ sessionId, followupId, action: candidate.action })
      expect(res.status).toBe(200)
      expect(res.body.tracking).toMatchObject({
        backfilled: 1,
        followupAction: 'action_taken',
      })

      const rows = await followupRows()
      const row = rows.find(
        (r) => (r.props as { followup_id?: string }).followup_id === followupId,
      )
      expect(row?.props).toMatchObject({
        followup_action: 'action_taken',
        followup_action_type: candidate.action,
      })
    }
  })

  it('空白 question：trim 后 400，不返回 200 + answer=null', async () => {
    resetAllFollowupSessions()
    const blank = await post({ question: '   ', sessionId: 's-blank' })
    expect(blank.status).toBe(400)
    expect((blank.body as unknown as { reason: string }).reason).toBe('invalid_question')
  })
})
