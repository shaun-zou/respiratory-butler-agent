/**
 * FE-03 接口证据夹具（M2-3；AC-20a 配套，BE-08 / RE-03 口径不修改）。
 *
 * 全部走真实接口（`/api/reminders/quota`、`/api/profile`），不 mock：
 * - 自定义窗口只能加严：01:00–05:00 时 23:45 / 02:00 / 05:00 仍静默，07:00 恢复；
 * - 关闭自定义（07:00–07:00）：02:30 仍静默，白天不静默；
 * - 日间自定义 13:00–14:00：13:30 静默，14:00 恢复；
 * - 夜间 LA-3 只落库：23:45 判定 recorded / silent，且不占当日非安全类预算。
 *
 * 运行（先启动服务）：FE03_BASE=http://127.0.0.1:3000 npx tsx scripts/fe-03-evidence.ts
 * 输出：docs/m2/fe-03/evidence/api-fixtures.json；结束时把 profile 恢复默认。
 */

import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const BASE = process.env.FE03_BASE ?? 'http://127.0.0.1:3000'
const OUT = join('docs', 'm2', 'fe-03', 'evidence', 'api-fixtures.json')

interface Check {
  id: string
  ok: boolean
  detail: unknown
}

const checks: Check[] = []

function check(id: string, ok: boolean, detail: unknown): void {
  checks.push({ id, ok, detail })
  if (!ok) console.error(`FAIL ${id}: ${JSON.stringify(detail)}`)
}

async function getQuota(at: string, type?: string): Promise<Record<string, any>> {
  const params = new URLSearchParams({ at })
  if (type) params.set('type', type)
  const res = await fetch(`${BASE}/api/reminders/quota?${params.toString()}`)
  if (!res.ok) throw new Error(`GET quota ${res.status}: ${await res.text()}`)
  return (await res.json()) as Record<string, any>
}

async function setProfile(quietStart: string, quietEnd: string, frequency: string, reason: string): Promise<Record<string, any>> {
  const res = await fetch(`${BASE}/api/profile`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      action: 'update',
      block: 'reminder',
      patch: { quietStart, quietEnd, frequency },
      reason,
    }),
  })
  if (!res.ok) throw new Error(`POST profile ${res.status}: ${await res.text()}`)
  return (await res.json()) as Record<string, any>
}

function snapshot(body: Record<string, any>) {
  return {
    at: body.at ?? null,
    policy: {
      intensity: body.policy?.intensity ?? null,
      dailyCap: body.policy?.dailyCap ?? null,
      quietWindow: body.policy?.quietWindow ?? null,
      quietEnabled: body.policy?.quietEnabled ?? null,
      quietSource: body.policy?.quietSource ?? null,
      nightWindow: body.policy?.nightWindow ?? null,
    },
    quiet: {
      start: body.quiet?.start ?? null,
      end: body.quiet?.end ?? null,
      enabled: body.quiet?.enabled ?? null,
      source: body.quiet?.source ?? null,
      active: body.quiet?.active ?? null,
      nextResumeAt: body.quiet?.nextResumeAt ?? null,
      label: body.quiet?.label ?? null,
    },
    counts: body.counts ?? null,
    remaining: body.remaining ?? null,
    urgentRemaining: body.urgentRemaining ?? null,
    push: body.push ?? null,
  }
}

async function main(): Promise<void> {
  const scenarios: Array<Record<string, unknown>> = []

  // 1) 自定义 01:00–05:00：只加严，不缩短夜间
  await setProfile('01:00', '05:00', 'normal', 'FE-03 证据夹具：自定义 01:00–05:00')
  const subsetChecks: Array<Record<string, any>> = []
  for (const at of [
    '2026-12-20T23:45:00+08:00',
    '2026-12-21T02:00:00+08:00',
    '2026-12-21T05:00:00+08:00',
    '2026-12-21T07:00:00+08:00',
  ]) {
    const body = await getQuota(at)
    subsetChecks.push({ requestedAt: at, ...snapshot(body) })
  }
  check(
    '自定义子集-23:45 夜间仍静默',
    subsetChecks[0]?.quiet?.active === true && subsetChecks[0]?.quiet?.enabled === true,
    subsetChecks[0],
  )
  check('自定义子集-02:00 静默', subsetChecks[1]?.quiet?.active === true, subsetChecks[1])
  check('自定义子集-05:00 仍静默（夜间底线）', subsetChecks[2]?.quiet?.active === true, subsetChecks[2])
  check('自定义子集-07:00 恢复', subsetChecks[3]?.quiet?.active === false, subsetChecks[3])
  scenarios.push({
    id: 'custom-0100-0500',
    profile: { quietStart: '01:00', quietEnd: '05:00', frequency: 'normal' },
    expectation: '自定义只能加严：夜间 23:30–07:00 仍静默，05:00 仍在夜间，07:00 恢复',
    checks: subsetChecks,
  })

  // 2) 关闭自定义 07:00–07:00：夜间仍静默，白天恢复
  await setProfile('07:00', '07:00', 'normal', 'FE-03 证据夹具：关闭自定义')
  const offNight = await getQuota('2026-12-21T02:30:00+08:00')
  const offDay = await getQuota('2026-12-21T13:30:00+08:00')
  check(
    '关闭自定义-02:30 仍静默',
    offNight.quiet?.enabled === false && offNight.quiet?.active === true,
    snapshot(offNight),
  )
  check('关闭自定义-13:30 恢复触达', offDay.quiet?.active === false, snapshot(offDay))
  scenarios.push({
    id: 'custom-off-0700-0700',
    profile: { quietStart: '07:00', quietEnd: '07:00', frequency: 'normal' },
    expectation: '零长度 = 关闭自定义时段；夜间 23:30–07:00 仍静默，日间立即恢复',
    checks: [
      { requestedAt: '2026-12-21T02:30:00+08:00', ...snapshot(offNight) },
      { requestedAt: '2026-12-21T13:30:00+08:00', ...snapshot(offDay) },
    ],
  })

  // 3) 日间自定义 13:00–14:00：13:30 加严，14:00 恢复
  await setProfile('13:00', '14:00', 'normal', 'FE-03 证据夹具：日间加严 13:00–14:00')
  const dayIn = await getQuota('2026-12-21T13:30:00+08:00')
  const dayOut = await getQuota('2026-12-21T14:00:00+08:00')
  check('日间自定义-13:30 静默', dayIn.quiet?.active === true, snapshot(dayIn))
  check('日间自定义-14:00 恢复', dayOut.quiet?.active === false, snapshot(dayOut))
  scenarios.push({
    id: 'custom-day-1300-1400',
    profile: { quietStart: '13:00', quietEnd: '14:00', frequency: 'normal' },
    expectation: '日间自定义只在 13:00–14:00 加严，14:00 立即恢复',
    checks: [
      { requestedAt: '2026-12-21T13:30:00+08:00', ...snapshot(dayIn) },
      { requestedAt: '2026-12-21T14:00:00+08:00', ...snapshot(dayOut) },
    ],
  })

  // 4) 恢复默认后，夜间 LA-3 只落库、不占日预算
  await setProfile('23:30', '07:00', 'normal', 'FE-03 证据夹具：恢复默认窗口')
  const dispatchRes = await fetch(`${BASE}/api/reminders/quota`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      level: 'LA-3',
      type: 'fe03_evidence_night',
      nightDate: '2026-12-21',
      at: '2026-12-21T23:45:00+08:00',
      quality: 'A',
    }),
  })
  if (!dispatchRes.ok) throw new Error(`POST quota ${dispatchRes.status}: ${await dispatchRes.text()}`)
  const dispatch = (await dispatchRes.json()) as Record<string, any>
  const afterNight = await getQuota('2026-12-21T23:45:00+08:00', 'fe03_evidence_night')
  check(
    '夜间 LA-3 只落库',
    dispatch.deliver === false && dispatch.recordOnly === true && dispatch.suppressReason === 'silent' && Array.isArray(dispatch.channels) && dispatch.channels.length === 0,
    {
      deliver: dispatch.deliver,
      recordOnly: dispatch.recordOnly,
      suppressReason: dispatch.suppressReason,
      channels: dispatch.channels,
      record: dispatch.record,
    },
  )
  check('夜间 LA-3 不占日预算', afterNight.counts?.deliveredToday === 0 && afterNight.remaining === 2, snapshot(afterNight))
  scenarios.push({
    id: 'night-la3-record-only',
    request: {
      level: 'LA-3',
      type: 'fe03_evidence_night',
      nightDate: '2026-12-21',
      at: '2026-12-21T23:45:00+08:00',
      quality: 'A',
    },
    expectation: '夜间 23:45 的 LA-3 只落库（recorded / silent / 渠道为空），当日非安全类剩余仍为 2',
    response: {
      deliver: dispatch.deliver ?? null,
      recordOnly: dispatch.recordOnly ?? null,
      suppressReason: dispatch.suppressReason ?? null,
      channels: dispatch.channels ?? null,
      window: dispatch.window ?? null,
      counts: dispatch.counts ?? null,
      remaining: dispatch.remaining ?? null,
      record: dispatch.record ?? null,
      quiet: dispatch.quiet ?? null,
      copy: dispatch.copy ?? null,
      push: dispatch.push ?? null,
    },
    after: snapshot(afterNight),
  })

  // 5) 收尾：恢复默认，避免影响后续浏览器证据
  await setProfile('23:30', '07:00', 'normal', 'FE-03 证据夹具：收尾恢复默认')
  const restored = await getQuota('2026-12-21T12:00:00+08:00')
  check(
    '收尾恢复默认',
    restored.policy?.intensity === 'normal' &&
      restored.policy?.dailyCap === 2 &&
      restored.quiet?.start === '23:30' &&
      restored.quiet?.end === '07:00',
    snapshot(restored),
  )

  const payload = {
    kind: 'FE-03 接口证据（真实接口，非 mock）',
    baseUrl: BASE,
    generatedAt: new Date().toISOString(),
    endpoint: 'GET /api/reminders/quota（BE-08）、POST /api/reminders/quota（BE-08）、POST /api/profile（既有配置）',
    note: '仅读取与写入 profile 设置；阈值、判定与接口口径均未修改。夜间 LA-3 用例的 type 为证据专用，不影响既有提醒类型。',
    scenarios,
    finalState: snapshot(restored),
    assertions: checks,
    passed: checks.every((c) => c.ok),
  }
  mkdirSync(dirname(OUT), { recursive: true })
  writeFileSync(OUT, `${JSON.stringify(payload, null, 2)}\n`)

  if (!payload.passed) {
    console.error(JSON.stringify(checks.filter((c) => !c.ok), null, 2))
    process.exitCode = 1
  } else {
    console.log(`FE-03 接口证据通过：${checks.length} 项断言，输出 ${OUT}`)
  }
}

await main()
