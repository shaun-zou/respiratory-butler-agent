/**
 * M2-2 FE-06 证据夹具生成。
 *
 * 用**真实路由** `POST /api/reports/followup` + 真实 PGlite 种子数据生成夹具：
 * 指标追问、人群追问、连续两轮未解决（候选卡）、同轮重复请求、高危短路，
 * 以及 400 / 403 / 404 的真实错误响应体。
 * 浏览器证据里需要注入的场景（错误态）直接复用这些真实响应，不再手写 payload。
 *
 * 运行（在仓库根目录；用独立临时库，避免与 dev server 抢锁）：
 *   rm -rf /tmp/fe06-fixtures-db
 *   PGLITE_DIR=/tmp/fe06-fixtures-db DB_AUTO_SEED=0 \
 *     ./node_modules/.bin/tsx docs/m2/fe-06/build-fixtures.ts
 *
 * 产物：docs/m2/fe-06/fixtures.json（入库，供 capture-browser.mjs 复现）。
 * 本脚本只读 telemetry_segments，不写库、不改 BE-06 接口与口径。
 */

import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { getRuntimeDb } from '@/lib/db/runtime'
import { SEED_DEVICE_SN, SEED_MODEL, ensureSeeded } from '@/lib/db/seed'
import { resetAllFollowupSessions } from '@/lib/reports/followup-context'

const OUT = join(dirname(fileURLToPath(import.meta.url)), 'fixtures.json')

const { db, client } = await getRuntimeDb()
await ensureSeeded(db)

const route = await import('@/app/api/reports/followup/route')
const followupPost = route.POST as (req: Request) => Promise<Response>

async function post(body: Record<string, unknown>): Promise<{ status: number; body: unknown }> {
  const res = await followupPost(
    new Request('http://localhost/api/reports/followup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  )
  return { status: res.status, body: await res.json() }
}

// 指标追问：真实 14 晚窗口 + KB 口径 + 锚点
const metric = await post({
  question: 'AHI 是什么意思',
  sessionId: 's-fe06-fixture-metric',
  followupId: 'fu-fe06-fixture-metric',
})

// 同轮重复请求：同一 followupId 重放，服务端标记 duplicate 且不推进轮数
const duplicate = await post({
  question: 'AHI 是什么意思',
  sessionId: 's-fe06-fixture-metric',
  followupId: 'fu-fe06-fixture-metric',
})

// 人群追问：D-9 未确认 → 来源不可标注降级，只给文案，不给分位
const population = await post({
  question: '我和同龄人比怎么样',
  sessionId: 's-fe06-fixture-population',
  followupId: 'fu-fe06-fixture-population',
})

// 连续两轮未解决：第 2 轮返回 3 张候选动作卡（单屏最多展示 2 张）
const candSession = 's-fe06-fixture-candidates'
await post({ question: '今晚吃什么', sessionId: candSession, followupId: 'fu-fe06-fixture-cand-1' })
const candidates = await post({
  question: '明天下雨吗',
  sessionId: candSession,
  followupId: 'fu-fe06-fixture-cand-2',
})

// 高危症状：L0 安全短路（安全首句不得截断）
const urgent = await post({
  question: '我昨晚胸痛',
  sessionId: 's-fe06-fixture-urgent',
  followupId: 'fu-fe06-fixture-urgent',
})

// 错误响应体（真实接口返回，供浏览器层 mock 注入）
const errors = {
  invalidQuestion: await post({ question: '   ', sessionId: 's-fe06-fixture-err' }),
  followupNotFound: await post({
    sessionId: 's-fe06-fixture-err',
    followupId: 'fu-fe06-fixture-missing',
    action: 'handoff',
  }),
  deviceNotOwned: await post({
    question: 'AHI 是什么意思',
    sessionId: 's-fe06-fixture-err',
    device: SEED_DEVICE_SN,
    userId: 'u-other',
  }),
}

resetAllFollowupSessions()

const fixtures = {
  meta: {
    generatedAt: new Date().toISOString(),
    device: SEED_DEVICE_SN,
    model: SEED_MODEL,
    source:
      'POST /api/reports/followup + PGlite 种子 30 夜（真实路由响应，非手写 payload）；400/403/404 错误体取自真实接口',
    note:
      '浏览器证据中注入 mock 的场景只替换响应，不修改组件逻辑；08 的 500 响应体为手写 {"error":"internal_error"}（真实接口无法稳定产生 500）',
  },
  metric,
  duplicate,
  population,
  candidates,
  urgent,
  errors,
}

writeFileSync(OUT, `${JSON.stringify(fixtures, null, 2)}\n`)
console.log(
  `已写入 ${OUT}：metric=${metric.status} duplicate=${duplicate.status} population=${population.status} ` +
    `candidates=${candidates.status} urgent=${urgent.status} errors=` +
    `${errors.invalidQuestion.status}/${errors.followupNotFound.status}/${errors.deviceNotOwned.status}`,
)
await client.close()
