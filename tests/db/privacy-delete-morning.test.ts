/**
 * 注销后晨报不可再返回旧指标（DP-03 / P0 真实写库回归）。
 *
 * 走真实路由与真实 PGlite：先取到种子后的晨报，再注销，再取晨报，
 * 必须从「有昨夜指标」变成「无数据/未上报」，不能被空库自动补种子写回来。
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dataDir = mkdtempSync(join(tmpdir(), 'pglite-privacy-morning-'))
process.env.PGLITE_DIR = dataDir
process.env.DB_AUTO_SEED = '0'

type Handler = (req: Request) => Promise<Response>

let morningGet: Handler
let deletePost: Handler

beforeAll(async () => {
  const morning = await import('@/app/api/reports/morning/route')
  const privacyDelete = await import('@/app/api/privacy/delete/route')
  morningGet = morning.GET as Handler
  deletePost = privacyDelete.POST as Handler
})

afterAll(async () => {
  const { getRuntimeDb } = await import('@/lib/db/runtime')
  const { client } = await getRuntimeDb()
  await client.close()
  rmSync(dataDir, { recursive: true, force: true })
})

describe('注销后晨报不再返回旧指标（DP-03）', () => {
  it('注销前能取到昨夜指标', async () => {
    const res = await morningGet(new Request('http://localhost/api/reports/morning'))
    expect(res.status).toBe(200)
    const body = (await res.json()) as { empty?: boolean; usage?: string | null; nightDate?: string }
    expect(body.empty).toBeUndefined()
    expect(body.nightDate).toBeTruthy()
    // 种子最后一夜为正常夜，必须给出真实使用时长（而不是空态）
    expect(body.usage).toMatch(/\d/)
  })

  it('注销删除遥测段、夜指标与设备绑定，只留最小留痕', async () => {
    const res = await deletePost(
      new Request('http://localhost/api/privacy/delete', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ confirm: 'DELETE' }),
      }),
    )
    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      ok: boolean
      kept: { telemetrySegments: number; nights: number; devices: number; auditTombstone: boolean }
      deleted: { counts: Record<string, number> }
    }
    expect(body.ok).toBe(true)
    expect(body.kept.telemetrySegments).toBe(0)
    expect(body.kept.nights).toBe(0)
    expect(body.kept.devices).toBe(0)
    expect(body.kept.auditTombstone).toBe(true)
    expect(body.deleted.counts.telemetry_segments).toBeGreaterThan(0)
  })

  it('注销后晨报返回无数据，不返回旧指标', async () => {
    const res = await morningGet(new Request('http://localhost/api/reports/morning'))
    expect(res.status).toBe(200)
    const body = (await res.json()) as Record<string, unknown>
    expect(body).toEqual({ empty: true })
    expect(body.usage).toBeUndefined()
    expect(body.ahi).toBeUndefined()
    expect(body.nightDate).toBeUndefined()
  })

  it('再次访问晨报也不会自动补种子', async () => {
    const first = (await (await morningGet(new Request('http://localhost/api/reports/morning'))).json()) as Record<
      string,
      unknown
    >
    const second = (await (await morningGet(new Request('http://localhost/api/reports/morning'))).json()) as Record<
      string,
      unknown
    >
    expect(first).toEqual({ empty: true })
    expect(second).toEqual({ empty: true })
  })
})
