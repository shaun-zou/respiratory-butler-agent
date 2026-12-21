/**
 * M2-3 FE-07 证据夹具生成（PG-16；FR-LIFE-01~13）。
 *
 * 用**真实路由**（`src/app/api/lifestyle/*`）+ 独立临时 PGlite 库生成：
 * 因素选择 → 周计划 → 三态打卡 → 提示（每日 ≤1）→ 归因（样本不足 / 观察到变化）
 * → ended 只读 → 冻结与校验错误体。
 *
 * 运行（仓库根目录；用独立临时库，避免与 dev server 抢锁）：
 *   rm -rf /tmp/fe07-fixtures-db
 *   TZ=Asia/Shanghai PGLITE_DIR=/tmp/fe07-fixtures-db \
 *     ./node_modules/.bin/tsx docs/m2/fe-07/build-fixtures.ts
 *
 * 产物：docs/m2/fe-07/fixtures.json（入库，供 capture-browser.mjs 与组件测试复用）。
 *
 * 标注：
 * - 因素「有 3 晚以上记录」是页面上的用户自述，`source=self_report`，不是设备实测；
 * - 归因的「观察到变化」夹具使用人工输入的三段对照（样本 4 晚、中间/结果指标各 1 项），
 *   仅用于证明页面能如实展示该结论与非因果标注，不代表任何真实疗效；
 * - 其余响应均来自真实链路。没有新增事件名，没有修改 BE-07 契约。
 */

import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { getSeededRuntimeDb } from '@/lib/db/runtime'

const OUT = join(dirname(fileURLToPath(import.meta.url)), 'fixtures.json')
const AT = '2026-12-21T19:30:00+08:00'
const WEEK = '2026-12-21'

const { client } = await getSeededRuntimeDb()

const factorsRoute = await import('@/app/api/lifestyle/factors/route')
const plansRoute = await import('@/app/api/lifestyle/plans/route')
const tasksRoute = await import('@/app/api/lifestyle/tasks/route')
const checkinsRoute = await import('@/app/api/lifestyle/checkins/route')
const tipsRoute = await import('@/app/api/lifestyle/tips/route')
const attributionsRoute = await import('@/app/api/lifestyle/attributions/route')
const weightsRoute = await import('@/app/api/lifestyle/weights/route')

type Handler = (req: Request) => Promise<Response>

async function call(
  handler: Handler,
  path: string,
  body?: Record<string, unknown>,
  method = body ? 'POST' : 'GET',
): Promise<{ request: unknown; status: number; body: unknown }> {
  const req = new Request(`http://localhost${path}`, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  })
  const res = await handler(req)
  return { request: body ?? null, status: res.status, body: await res.json() }
}

// 1) 因素选择：体重自述有 3 晚以上 → 可主攻；体位记录不足 → 只观察
const factorsSave = await call(factorsRoute.POST as Handler, '/api/lifestyle/factors', {
  factors: [
    { factor: 'weight', signal: 'present', evidenceNights: 3, actionable: true, source: 'self_report' },
    { factor: 'position', signal: 'insufficient', evidenceNights: null, actionable: true, source: 'self_report' },
  ],
})
const factorsRead = await call(factorsRoute.GET as Handler, '/api/lifestyle/factors')

// 2) 周计划：周一归一，≤3 微任务
const planGenerate = await call(plansRoute.POST as Handler, '/api/lifestyle/plans', {
  action: 'generate',
  at: AT,
})
const planRead = await call(plansRoute.GET as Handler, `/api/lifestyle/plans?at=${encodeURIComponent(AT)}`)

const planBody = planRead.body as {
  view?: { currentTasks?: Array<{ id: number; taskKey: string }> } | null
}
const firstTask = planBody.view?.currentTasks?.[0] ?? null

// 3) 三态打卡：做到（页面不读取设备数据，hasDeviceData=false）
const checkin = firstTask
  ? await call(checkinsRoute.POST as Handler, '/api/lifestyle/checkins', {
      taskId: firstTask.id,
      status: 'done',
      hasDeviceData: false,
      at: AT,
    })
  : null

// 4) 提示：每日 ≤1；同一天第二次返回 lifestyle_daily_cap
const tip = await call(tipsRoute.POST as Handler, '/api/lifestyle/tips', { at: AT })
const tipAgain = await call(tipsRoute.POST as Handler, '/api/lifestyle/tips', { at: AT })
const checkinsRead = await call(
  checkinsRoute.GET as Handler,
  `/api/lifestyle/checkins?at=${encodeURIComponent(AT)}`,
)

// 5) 归因：真实执行段 + 样本缺失 → 只展示趋势
const attributionTrend = await call(attributionsRoute.POST as Handler, '/api/lifestyle/attributions', {
  factor: 'weight',
  weekStart: WEEK,
  periodStart: WEEK,
  periodEnd: WEEK,
  computeExecutionFromCheckins: true,
  sampleNights: null,
  conclusion: 'insufficient_sample',
  conclusionNote: '本期没有可用的同类样本晚数，只展示趋势，不判断效果。',
})

// 6) 归因展示夹具：人工输入三段对照，仅验证「观察到变化 + 非因果」展示
const attributionObserved = await call(attributionsRoute.POST as Handler, '/api/lifestyle/attributions', {
  factor: 'position',
  weekStart: WEEK,
  periodStart: WEEK,
  periodEnd: WEEK,
  execution: { taskCount: 1, expectedTaskDays: 7, checkedCount: 6, doneCount: 5, alternativeCount: 1, notDoneCount: 0, completionRate: 0.857 },
  intermediateMetrics: { sideSleepRatio: 0.62 },
  resultMetrics: { ahi: 3.2, leakP95: 6 },
  sampleNights: 4,
  executionWeeks: 2,
  comparable: true,
  confounders: [],
  conclusion: 'observed',
  conclusionNote: '执行期侧卧占比上升，同期整夜 AHI 有变化；样本 4 晚，仅作观察记录。',
})
const attributionsRead = await call(attributionsRoute.GET as Handler, '/api/lifestyle/attributions')

// 6.1) 体重：手动有值 + 设备同步缺失；缺失保持 null
const weightManual = await call(weightsRoute.POST as Handler, '/api/lifestyle/weights', {
  measuredDate: WEEK,
  weightKg: 72.4,
  source: 'manual',
})
const weightWearableMissing = await call(weightsRoute.POST as Handler, '/api/lifestyle/weights', {
  measuredDate: '2026-12-20',
  weightKg: null,
  source: 'wearable',
})
const weightsRead = await call(
  weightsRoute.GET as Handler,
  '/api/lifestyle/weights?from=2026-11-23&to=2026-12-21',
)

// 6.2) 版本调整与恢复：锁定微任务跨版本带入
const lockTask = firstTask
  ? await call(
      tasksRoute.PATCH as Handler,
      '/api/lifestyle/tasks',
      { taskId: firstTask.id, status: 'active', locked: true },
      'PATCH',
    )
  : null
const planAdjust = await call(plansRoute.POST as Handler, '/api/lifestyle/plans', {
  action: 'adjust',
  weekStart: WEEK,
  abilityLevel: 2,
  adjustmentReason: '验证版本恢复与锁定带入',
})
const planRestore = await call(plansRoute.POST as Handler, '/api/lifestyle/plans', {
  action: 'restore',
  weekStart: WEEK,
  targetRevision: 1,
})
const planRestoredRead = await call(
  plansRoute.GET as Handler,
  `/api/lifestyle/plans?at=${encodeURIComponent(AT)}`,
)
const restoreInvalid = await call(plansRoute.POST as Handler, '/api/lifestyle/plans', {
  action: 'restore',
  weekStart: WEEK,
  targetRevision: 99,
})

// 6.3) 断签询问 → interruption_skip 确认 → 不再询问
// action=ack 不接收 at；用 APP_NOW 固定服务端「当前时间」到 12-25 复核
const previousAppNow = process.env.APP_NOW
process.env.APP_NOW = '2026-12-25T19:30:00+08:00'
const interruptionEngagement = await call(
  checkinsRoute.GET as Handler,
  '/api/lifestyle/checkins?at=2026-12-25T19:30:00%2B08:00',
)
const interruptionAck = await call(plansRoute.POST as Handler, '/api/lifestyle/plans', {
  action: 'ack',
  weekStart: WEEK,
  kind: 'interruption_skip',
  ackKey: (interruptionEngagement.body as { engagement: { ackKey: string } }).engagement.ackKey,
})
const interruptionAcked = await call(
  checkinsRoute.GET as Handler,
  '/api/lifestyle/checkins?at=2026-12-25T19:30:00%2B08:00',
)

// 6.4) 暂停到期 → 只问一次恢复 → 确认后不再询问
process.env.APP_NOW = '2026-12-21T19:30:00+08:00'
await call(plansRoute.POST as Handler, '/api/lifestyle/plans', {
  action: 'status',
  weekStart: WEEK,
  status: 'paused',
  reason: '验证期末恢复询问',
})
process.env.APP_NOW = '2026-12-28T19:30:00+08:00'
const pauseResumeEngagement = await call(
  checkinsRoute.GET as Handler,
  '/api/lifestyle/checkins?at=2026-12-28T19:30:00%2B08:00',
)
const pauseResumeAck = await call(plansRoute.POST as Handler, '/api/lifestyle/plans', {
  action: 'ack',
  weekStart: WEEK,
  kind: 'pause_resume',
  ackKey: (pauseResumeEngagement.body as { engagement: { ackKey: string } }).engagement.ackKey,
})
const pauseResumeAcked = await call(
  checkinsRoute.GET as Handler,
  '/api/lifestyle/checkins?at=2026-12-28T19:30:00%2B08:00',
)
process.env.APP_NOW = '2026-12-21T19:30:00+08:00'
const planResume = await call(plansRoute.POST as Handler, '/api/lifestyle/plans', {
  action: 'status',
  weekStart: WEEK,
  status: 'active',
  reason: '恢复后验证 ended',
})
process.env.APP_NOW = previousAppNow

// 7) ended 只读：内容/任务/打卡冻结；非法状态迁移 400
const planEnded = await call(plansRoute.POST as Handler, '/api/lifestyle/plans', {
  action: 'status',
  weekStart: WEEK,
  status: 'ended',
  reason: '用户在证据脚本中结束计划',
})
const planEndedRead = await call(
  plansRoute.GET as Handler,
  `/api/lifestyle/plans?at=${encodeURIComponent(AT)}`,
)
const endedAdjust = await call(plansRoute.POST as Handler, '/api/lifestyle/plans', {
  action: 'adjust',
  weekStart: WEEK,
  adjustmentReason: '结束后不应允许改版',
  abilityLevel: 2,
})
const endedResume = await call(plansRoute.POST as Handler, '/api/lifestyle/plans', {
  action: 'status',
  weekStart: WEEK,
  status: 'active',
})
const endedCheckin = firstTask
  ? await call(checkinsRoute.POST as Handler, '/api/lifestyle/checkins', {
      taskId: firstTask.id,
      status: 'done',
      hasDeviceData: false,
      at: AT,
    })
  : null
const endedTaskPatch = firstTask
  ? await call(
      tasksRoute.PATCH as Handler,
      '/api/lifestyle/tasks',
      { taskId: firstTask.id, status: 'paused' },
      'PATCH',
    )
  : null

// 8) 校验错误体：0 冒充缺失
const zeroNights = await call(factorsRoute.POST as Handler, '/api/lifestyle/factors', {
  factors: [{ factor: 'weight', signal: 'present', evidenceNights: 0, actionable: true }],
})

const fixtures = {
  meta: {
    generatedAt: new Date().toISOString(),
    at: AT,
    weekStart: WEEK,
    source:
      '真实路由 /api/lifestyle/{factors,plans,tasks,checkins,tips,attributions} + 独立 PGlite 库（非手写页面数据）',
    user: 'u-seed-1',
    note:
      '因素「3 晚以上」为用户自述（source=self_report），不是设备实测；观察到变化的归因夹具使用人工输入的三段对照，仅验证展示与非因果标注，不代表疗效。',
  },
  factorsSave,
  factorsRead,
  planGenerate,
  planRead,
  checkin,
  tip,
  tipAgain,
  checkinsRead,
  attributionTrend,
  attributionObserved,
  attributionsRead,
  weightManual,
  weightWearableMissing,
  weightsRead,
  lockTask,
  planAdjust,
  planRestore,
  planRestoredRead,
  restoreInvalid,
  interruptionEngagement,
  interruptionAck,
  interruptionAcked,
  pauseResumeEngagement,
  pauseResumeAck,
  pauseResumeAcked,
  planResume,
  planEnded,
  planEndedRead,
  endedAdjust,
  endedResume,
  endedCheckin,
  endedTaskPatch,
  zeroNights,
}

writeFileSync(OUT, `${JSON.stringify(fixtures, null, 2)}\n`)
console.log(
  `已写入 ${OUT}：plan=${planGenerate.status} checkin=${checkin?.status ?? 'n/a'} ` +
    `tip=${tip.status}/${tipAgain.status} attr=${attributionTrend.status}/${attributionObserved.status} ` +
    `ended=${planEnded.status} frozen=${endedAdjust.status}/${endedCheckin?.status ?? 'n/a'} ` +
    `zeroNights=${zeroNights.status}`,
)

await client.close()
