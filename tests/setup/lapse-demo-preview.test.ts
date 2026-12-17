/**
 * `?demo=lapse` 可重复演示预览（T5 / BB-5 / AC-30）。
 *
 * 锁定：每次带参数都出关切卡片；随访草稿只落固定 demo 会话并复用同一张单，
 * 不重复建单；无参数首页不出卡片；production 忽略 demo。
 * 不改 guard 判定、阈值与 SA/AR 话术，也不改真实链路的「只发一次、不二次劝说」。
 */

import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'

const HOME = readFileSync(join(process.cwd(), 'src/app/page.tsx'), 'utf8')
const ROUTE_SRC = readFileSync(join(process.cwd(), 'src/app/api/churn/scan/route.ts'), 'utf8')

// 路由用运行时数据库单例：指向一次性临时目录，避免污染开发库
process.env.PGLITE_DIR = mkdtempSync(join(tmpdir(), 'pglite-demo-lapse-'))
process.env.DB_AUTO_SEED = '0'
delete process.env.APP_ENV

const { GET, POST } = await import('@/app/api/churn/scan/route')
const { DEMO_LAPSE_SESSION_ID } = await import('@/lib/setup/demo-lapse')

interface ScanView {
  signal: string | null
  detail: string | null
  demo?: boolean
  suppressed: boolean
  care: { text: string; options: string[] } | null
  ticket: { id: string } | null
  created?: boolean
}

function get(query: string): Promise<Response> {
  return GET(new Request(`http://localhost/api/churn/scan${query}`))
}

function post(body: Record<string, unknown>, query = ''): Promise<Response> {
  return POST(
    new Request(`http://localhost/api/churn/scan${query}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  )
}

const DEMO_QUERY = `?cohort=PB-2&demo=lapse`

describe('?demo=lapse 可重复预览', () => {
  it('第一次：出卡片与三个卡点选项，尚无随访草稿', async () => {
    const body = (await (await get(DEMO_QUERY)).json()) as ScanView
    expect(body.signal).toBe('no_use_3n')
    expect(body.demo).toBe(true)
    expect(body.care?.text).toContain('最近戴得少了些')
    expect(body.care?.options).toEqual(['漏气', '憋闷', '入睡难'])
    expect(body.ticket).toBeNull()
  })

  it('第一次 POST：在固定 demo 会话建 1 张随访草稿', async () => {
    const res = await post({ sessionId: 's-local', cohort: 'PB-2', demo: true }, '?demo=lapse')
    const body = (await res.json()) as ScanView
    expect(body.created).toBe(true)
    expect(body.ticket?.id).toBeTruthy()
    expect(DEMO_LAPSE_SESSION_ID).toBe('s-demo-lapse')
  })

  it('第二次 GET/POST：仍出卡片，且复用同一张草稿不重复建单', async () => {
    const first = (await (await get(DEMO_QUERY)).json()) as ScanView
    expect(first.care).not.toBeNull()
    expect(first.suppressed).toBe(false)
    const firstId = first.ticket?.id

    const second = (await (await get(DEMO_QUERY)).json()) as ScanView
    expect(second.care?.options).toEqual(['漏气', '憋闷', '入睡难'])
    expect(second.ticket?.id).toBe(firstId)

    const again = (await (
      await post({ sessionId: 's-local', cohort: 'PB-2', demo: true }, '?demo=lapse')
    ).json()) as ScanView
    expect(again.created).toBe(false)
    expect(again.ticket?.id).toBe(firstId)
    expect(again.care?.text).toContain('最近戴得少了些')
  })

  it('无参数：真实链路不因演示草稿出卡片', async () => {
    const body = (await (await get('?cohort=PB-2')).json()) as ScanView
    expect(body.demo).toBe(false)
    expect(body.care).toBeNull()
    // 真实会话（s-local）里没有演示草稿
    expect(body.ticket).toBeNull()
  })

  it('production 忽略 demo：不注入流失，也不出卡片', async () => {
    process.env.APP_ENV = 'production'
    try {
      const body = (await (await get(DEMO_QUERY)).json()) as ScanView
      expect(body.demo).toBe(false)
      expect(body.care).toBeNull()
    } finally {
      delete process.env.APP_ENV
    }
  })

  it('首页接线：真实会话与 demo 会话分离，已有草稿不重复创建', () => {
    expect(HOME).toContain('DEMO_LAPSE_SESSION_ID')
    expect(HOME).toContain('if (d.ticket)')
    expect(HOME).toContain("fetch('/api/churn/scan?demo=lapse'")
    expect(HOME).toContain('sessionId: DEMO_LAPSE_SESSION_ID')
    expect(HOME).toContain('/handoff?sessionId=${demoLapse ? DEMO_LAPSE_SESSION_ID')
    expect(ROUTE_SRC).toContain('const sessionId = demo ? DEMO_LAPSE_SESSION_ID')
    expect(ROUTE_SRC).toContain('sessionId,')
  })
})

afterAll(() => {
  delete process.env.PGLITE_DIR
})
