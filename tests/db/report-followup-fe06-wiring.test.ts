/**
 * M2-2 FE-06 · 追问交互与真实接口的接线（FR-RPT-08 / S4）。
 *
 * 本文件不重复 BE-06 的接口验收，只锁定「前端发出的请求体」与「接口真实响应」能对上：
 * 1) 新问题：`followupId` + `question` + 锚点（`anchor.metric` / `anchor.nightDate`）→ 200 且能回到原指标；
 * 2) 同轮重试 / 刷新后再问同一句：同一 `followupId` → `duplicate=true`，`unresolvedRounds` 不推进；
 * 3) 换问题才推进轮数，第 2 轮拿到 3 张候选卡；
 * 4) 候选卡点击：`{ followupId, action }` 原样回填 → `action_taken`，不新建事件；
 * 5) 错误响应（400 / 404）经前端错误映射后仍是可恢复出口。
 *
 * 走真实路由 + 真实 PGlite（与 BE-06 同一套），请求体由 `src/lib/reports/followup-ui.ts` 生成。
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getRuntimeDb } from '@/lib/db/runtime'
import { resetAllFollowupSessions } from '@/lib/reports/followup-context'
import {
  buildActionRequest,
  buildQuestionRequest,
  deriveClientFollowupId,
  followupErrorView,
  type FollowupResultView,
} from '@/lib/reports/followup-ui'

const dataDir = mkdtempSync(join(tmpdir(), 'pglite-fe06-wiring-'))
process.env.PGLITE_DIR = dataDir
process.env.DB_AUTO_SEED = '0'

const SESSION = 's-fe06-web-1'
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

interface ApiResponse {
  status: number
  body: (FollowupResultView & { reason?: string }) | null
}

async function post(body: Record<string, unknown>): Promise<ApiResponse> {
  const res = await followupPost(
    new Request('http://localhost/api/reports/followup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  )
  return { status: res.status, body: (await res.json()) as ApiResponse['body'] }
}

function round(question: string, over: { sessionId?: string } = {}) {
  const sessionId = over.sessionId ?? SESSION
  return buildQuestionRequest({
    sessionId,
    followupId: deriveClientFollowupId({ sessionId, anchorReport: 'weekly', question }),
    question,
    anchorReport: 'weekly',
    anchor: null,
  })
}

describe('M2-2 FE-06 接线 · 新问题与回到原指标', () => {
  it('前端请求体直接可用：200、落事件、锚点回到 AHI 指标页', async () => {
    resetAllFollowupSessions()
    const { status, body } = await post(round('AHI 是什么意思'))
    expect(status).toBe(200)
    expect(body?.followupId.startsWith('fu-fe-')).toBe(true)
    expect(body?.duplicate).toBe(false)
    expect(body?.anchor?.path).toBe('/reports/metric?m=ahi')
    expect(body?.answer?.text.length).toBeGreaterThan(0)
    expect(body?.tracking).toMatchObject({ written: 1, skipped: 0 })
    expect(body?.unresolvedRounds).toBe(0)
  })

  it('第二轮追问带上一轮锚点：指代问题（它）也能落到同一指标', async () => {
    resetAllFollowupSessions()
    const first = await post(round('AHI 是什么意思'))
    const followup = buildQuestionRequest({
      sessionId: SESSION,
      followupId: deriveClientFollowupId({
        sessionId: SESSION,
        anchorReport: 'weekly',
        question: '它高了怎么办',
      }),
      question: '它高了怎么办',
      anchorReport: 'weekly',
      anchor: first.body!.anchor,
    })
    expect(followup).toMatchObject({ metric: 'ahi', night: '2026-12-20' })
    const second = await post(followup)
    expect(second.status).toBe(200)
    expect(second.body?.anchor?.metric).toBe('ahi')
  })
})

describe('M2-2 FE-06 接线 · 同轮重试不推进轮数', () => {
  it('同一请求体重试：duplicate=true，未解决轮数保持，事件只落一条', async () => {
    resetAllFollowupSessions()
    const body = round('今晚吃什么')
    const first = await post(body)
    expect(first.status).toBe(200)
    expect(first.body?.unresolvedRounds).toBe(1)
    expect(first.body?.duplicate).toBe(false)

    for (let i = 0; i < 2; i += 1) {
      const replay = await post(body)
      expect(replay.status).toBe(200)
      expect(replay.body?.duplicate).toBe(true)
      expect(replay.body?.unresolvedRounds).toBe(1)
      expect(replay.body?.candidates).toEqual([])
      expect(replay.body?.tracking).toMatchObject({ written: 0, skipped: 1 })
    }

    // 换问题才推进到第 2 轮，并给出 3 张候选卡
    const next = await post(round('明天下雨吗'))
    expect(next.body?.unresolvedRounds).toBe(2)
    expect(next.body?.candidates.map((c) => c.action)).toEqual(['view_trend', 'handoff', 'save_to_visit'])
  })
})

describe('M2-2 FE-06 接线 · 候选动作回填', () => {
  it('三张候选卡的 action 原样回填都能落库为 action_taken', async () => {
    // 每张候选卡用独立会话：同一轮只能回填一次（BE-06 回填幂等，已 action_taken 不再更新）
    const candidates = ['view_trend', 'handoff', 'save_to_visit'] as const
    for (const action of candidates) {
      resetAllFollowupSessions()
      const sessionId = `s-fe06-cand-${action}`
      await post(round('今晚吃什么', { sessionId }))
      const next = await post(round('明天下雨吗', { sessionId }))
      expect(next.status).toBe(200)
      expect(next.body?.candidates.map((c) => c.action)).toEqual(candidates)

      const candidate = next.body!.candidates.find((c) => c.action === action)!
      const res = await post(
        buildActionRequest({ sessionId, followupId: next.body!.followupId, action: candidate.action }),
      )
      expect(res.status).toBe(200)
      expect(res.body?.tracking).toMatchObject({ backfilled: 1, followupAction: 'action_taken' })
      expect(res.body?.answer).toBeNull()
    }
  })

  it('动作绑定不存在的轮次：404 经前端映射为可重新提问的出口', async () => {
    resetAllFollowupSessions()
    const res = await post(
      buildActionRequest({ sessionId: SESSION, followupId: 'fu-fe-00000000', action: 'handoff' }),
    )
    expect(res.status).toBe(404)
    const view = followupErrorView({ status: res.status, reason: res.body?.reason ?? null })
    expect(view.kind).toBe('not_found')
    expect(view.text).toContain('重新问一次')
    expect(view.secondary.href).toBe('/reports')
  })

  it('400 空白问题经前端映射为「重新提交」而不是伪造回答', async () => {
    const res = await post({ sessionId: SESSION, question: '' })
    expect(res.status).toBe(400)
    const view = followupErrorView({ status: res.status })
    expect(view.kind).toBe('invalid')
    expect(view.retryLabel).toBe('重新提交')
  })
})
