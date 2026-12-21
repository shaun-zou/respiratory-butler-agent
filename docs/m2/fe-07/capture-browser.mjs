/**
 * FE-07 真实浏览器证据（M2-3；PG-16；FR-LIFE-01~13；AC-20a 主）。
 *
 * 用真实 Chrome（CDP）+ 真实 `next start` + 真实 PGlite 接口，在 390 / 320 / 320 + 1.5 倍字号下走通：
 * 空态 → 选因素 → 生成计划 → 锁定 → 三态打卡 → 提示（含每日 ≤1）→ 归因（样本不足/观察到）
 * → 体重（手动 + 设备同步缺失）→ 调整后恢复上一版 → 断签确认 → 暂停到期恢复询问
 * → ended 只读 → 接口不可用的错误态与重试。
 *
 * 证据口径：
 * - 除「观察到变化」归因使用人工三段对照夹具（docs/m2/fe-07/fixtures.json#attributionObserved）外，
 *   其余均为真实接口；错误态用 CDP 阻断 `/api/lifestyle/*` 制造真实网络失败，不替换响应体。
 * - `?at=` 只把时间参数传给真实接口；`action=ack` 不接收 at，因此证据服务用 `APP_NOW=2026-12-28T19:30` 固定
 *   服务端当前时间（仍走真实判定），页面主流程仍用 `at=2026-12-21`。
 * - 每个场景都测量 `scrollWidth/clientWidth` 与可点元素尺寸，截图数值与 fixtures 自洽，正文不得出现 undefined/NaN。
 *
 * 用法（每个 viewport 用独立 PGLITE_DIR + APP_NOW 起 fresh 服务）：
 *   TZ=Asia/Shanghai APP_NOW=2026-12-28T19:30:00+08:00 PGLITE_DIR=/tmp/fe07-db-390 \
 *     ./node_modules/.bin/next start -p 3101
 *   FE07_BASE=http://127.0.0.1:3101 FE07_LABEL=390 FE07_WIDTH=390 \
 *     node docs/m2/fe-07/capture-browser.mjs
 */

import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const BASE = process.env.FE07_BASE ?? 'http://127.0.0.1:3100'
const LABEL = process.env.FE07_LABEL ?? '390'
const WIDTH = Number(process.env.FE07_WIDTH ?? 390)
const FONT_SCALE = Number(process.env.FE07_FONT ?? 100)
const MAIN_AT = '2026-12-21T19:30:00+08:00'
const INTERRUPT_AT = '2026-12-25T19:30:00+08:00'
const PAUSE_AT = '2026-12-28T19:30:00+08:00'
const WEEK = '2026-12-21'
const OUT_DIR = 'docs/m2/fe-07'
const SHOT_DIR = join(OUT_DIR, 'screenshots')
const EVID_DIR = join(OUT_DIR, 'evidence')
const DEBUG_PORT = Number(process.env.FE07_CDP_PORT ?? 9447)
const CHROME = process.env.CHROME_BIN ?? '/opt/google/chrome/chrome'

mkdirSync(SHOT_DIR, { recursive: true })
mkdirSync(EVID_DIR, { recursive: true })

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const checks = []
function check(id, ok, detail) {
  checks.push({ id, ok: Boolean(ok), detail })
  if (!ok) console.error(`FAIL ${id}: ${detail}`)
}

const chrome = spawn(
  CHROME,
  [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--hide-scrollbars',
    '--mute-audio',
    `--remote-debugging-port=${DEBUG_PORT}`,
    `--user-data-dir=/tmp/fe07-chrome-${LABEL}-${process.pid}`,
    '--window-size=1200,900',
    'about:blank',
  ],
  { stdio: 'ignore' },
)

async function waitJson(url, tries = 80) {
  for (let i = 0; i < tries; i += 1) {
    try {
      const res = await fetch(url)
      if (res.ok) return await res.json()
    } catch {
      /* 浏览器还没起来 */
    }
    await sleep(250)
  }
  throw new Error(`无法连接 CDP：${url}`)
}

const list = await waitJson(`http://127.0.0.1:${DEBUG_PORT}/json/list`)
const target = list.find((item) => item.type === 'page')
if (!target) throw new Error('没有找到 page target')

const ws = new WebSocket(target.webSocketDebuggerUrl)
await new Promise((resolve, reject) => {
  ws.onopen = resolve
  ws.onerror = reject
})

let msgId = 0
const pending = new Map()
ws.onmessage = (event) => {
  const msg = JSON.parse(event.data)
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id)
    pending.delete(msg.id)
    if (msg.error) reject(new Error(JSON.stringify(msg.error)))
    else resolve(msg.result)
  }
}
function send(method, params = {}) {
  msgId += 1
  const id = msgId
  const promise = new Promise((resolve, reject) => pending.set(id, { resolve, reject }))
  ws.send(JSON.stringify({ id, method, params }))
  return promise
}

const consoleErrors = []
await send('Page.enable')
await send('Runtime.enable')
await send('Log.enable')
await send('Network.enable')
ws.addEventListener('message', (event) => {
  const msg = JSON.parse(event.data)
  if (msg.method === 'Runtime.exceptionThrown') {
    consoleErrors.push(msg.params.exceptionDetails?.text ?? 'exception')
  }
  if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
    consoleErrors.push({ url: msg.params.entry.url ?? '', text: msg.params.entry.text })
  }
})

async function evaluate(expression) {
  const result = await send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
  })
  if (result.exceptionDetails) {
    throw new Error(`${result.exceptionDetails.text}：${JSON.stringify(result.exceptionDetails.exception)}`)
  }
  return result.result.value
}

async function applyFont() {
  if (FONT_SCALE === 100) return
  await evaluate(`document.documentElement.style.fontSize='${FONT_SCALE}%'; true`)
  await sleep(250)
}

async function waitFor(expression, tries = 100) {
  for (let i = 0; i < tries; i += 1) {
    try {
      if (await evaluate(expression)) return
    } catch {
      /* 页面还在导航 */
    }
    await sleep(250)
  }
  const body = await evaluate(`document.body?.innerText?.slice(0, 1200) ?? ''`).catch(() => '')
  throw new Error(`等待超时：${expression}\n${body}`)
}

function pageUrl(at) {
  return `/lifestyle?at=${encodeURIComponent(at)}`
}

async function goto(at) {
  await send('Emulation.setDeviceMetricsOverride', {
    width: WIDTH,
    height: 900,
    deviceScaleFactor: 1,
    mobile: true,
    screenWidth: WIDTH,
    screenHeight: 900,
  })
  await send('Page.navigate', { url: `${BASE}${pageUrl(at)}` })
  await waitFor(`!!document.querySelector('[data-testid="fe07-factor"]')`)
  await applyFont()
  await sleep(300)
}

async function reload() {
  await send('Page.reload', { ignoreCache: false })
  await waitFor(
    `!!document.querySelector('[data-testid="fe07-factor"]') || document.body.innerText.includes('这次没加载出来')`,
  )
  await applyFont()
  await sleep(300)
}

async function bodyText() {
  return evaluate(`(document.body?.innerText ?? '').replace(/\\s+/g, ' ').trim()`)
}

async function click(selector) {
  const ok = await evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return false;
    el.click();
    return true;
  })()`)
  if (!ok) throw new Error(`找不到可点击元素：${selector}`)
  await sleep(300)
}

async function clickText(label, scope = null) {
  const ok = await evaluate(`(() => {
    const root = document.querySelector(${JSON.stringify(scope)});
    const nodes = Array.from((root || document).querySelectorAll('button'));
    const el = nodes.find((item) => (item.textContent || '').replace(/\\s+/g, ' ').trim() === ${JSON.stringify(label)});
    if (!el) return false;
    el.click();
    return true;
  })()`)
  if (!ok) throw new Error(`找不到按钮：${label}`)
  await sleep(400)
}

async function setInput(selector, value) {
  const ok = await evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return el.value;
  })()`)
  await sleep(250)
  return ok
}

async function waitNotice(needle) {
  await waitFor(
    `(document.querySelector('[aria-live="polite"]')?.textContent || '').includes(${JSON.stringify(needle)})`,
  )
  await sleep(300)
}

async function screenshot(name) {
  await sleep(250)
  const metrics = await send('Page.getLayoutMetrics')
  const width = Math.ceil(metrics.cssContentSize.width)
  const height = Math.ceil(metrics.cssContentSize.height)
  const shot = await send('Page.captureScreenshot', {
    format: 'png',
    fromSurface: true,
    captureBeyondViewport: true,
    clip: { x: 0, y: 0, width, height, scale: 1 },
  })
  const file = join(SHOT_DIR, `${LABEL}-${name}.png`)
  writeFileSync(file, Buffer.from(shot.data, 'base64'))
  return { file, width, height }
}

async function overflowReport() {
  return evaluate(`(() => {
    const doc = document.documentElement;
    const offenders = Array.from(document.querySelectorAll('*'))
      .filter((el) => el.getBoundingClientRect().right > window.innerWidth + 1)
      .slice(0, 8)
      .map((el) => ({
        tag: el.tagName,
        cls: String(el.className).slice(0, 80),
        right: Math.round(el.getBoundingClientRect().right),
      }));
    return {
      width: window.innerWidth,
      rootFontSize: getComputedStyle(doc).fontSize,
      scrollWidth: doc.scrollWidth,
      clientWidth: doc.clientWidth,
      overflow: doc.scrollWidth > doc.clientWidth + 1,
      offenders,
    };
  })()`)
}

/** 可点元素实际渲染尺寸；AC-20a 要求 ≥44pt（CSS px） */
async function tinyTargets() {
  return evaluate(`(() => {
    const nodes = Array.from(document.querySelectorAll('button,a,select,input,summary'));
    return nodes
      .filter((el) => {
        const rect = el.getBoundingClientRect();
        const visible = rect.width > 0 && rect.height > 0;
        return visible && (rect.height < 44 || rect.width < 44);
      })
      .slice(0, 10)
      .map((el) => ({
        tag: el.tagName,
        text: (el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 24),
        width: Math.round(el.getBoundingClientRect().width),
        height: Math.round(el.getBoundingClientRect().height),
      }));
  })()`)
}

async function domSnapshot() {
  return evaluate(`(() => {
    const pick = (id) => (document.querySelector('[data-testid="' + id + '"]')?.textContent || '').replace(/\\s+/g, ' ').trim();
    return {
      factor: pick('fe07-factor'),
      plan: pick('fe07-plan'),
      ended: pick('fe07-ended-banner'),
      tip: pick('fe07-tip-result'),
      attribution: pick('fe07-attribution'),
      weight: pick('fe07-weight'),
      interrupt: pick('fe07-interrupt'),
      notice: (document.querySelector('[aria-live="polite"]')?.textContent || '').replace(/\\s+/g, ' ').trim(),
      checkinButtons: Array.from(document.querySelectorAll('[data-testid^="fe07-checkin-"]')).map((el) => el.getAttribute('data-testid')),
      tasks: Array.from(document.querySelectorAll('[data-testid^="fe07-task-"]')).map((el) => el.getAttribute('data-testid')),
      font: getComputedStyle(document.documentElement).fontSize,
    };
  })()`)
}

async function api(path) {
  const res = await fetch(`${BASE}${path}`)
  return { status: res.status, body: await res.json().catch(() => null) }
}

async function postApi(path, body) {
  const res = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  return { status: res.status, body: await res.json().catch(() => null) }
}

const manifest = {
  kind: 'FE-07 真实浏览器证据',
  label: LABEL,
  baseUrl: BASE,
  viewport: WIDTH,
  fontScale: FONT_SCALE,
  at: { main: MAIN_AT, interruption: INTERRUPT_AT, pause: PAUSE_AT },
  serverAppNow: '2026-12-28T19:30:00+08:00',
  weekStart: WEEK,
  browser: 'headless Chrome via CDP（真实页面 + 真实 /api/lifestyle/*）',
  fixtures: {
    note:
      '除「观察到变化」归因使用人工三段对照夹具（sampleNights=4，仅验证展示与非因果标注）外，其余均为真实接口；错误态为真实网络阻断，不是手写响应体。',
    fixtureFile: 'docs/m2/fe-07/fixtures.json',
  },
  screenshots: [],
  checks,
  consoleErrors,
}

/** 每个场景统一测量：整页宽度、可点尺寸、DOM、截图，并写入断言 */
async function finish(name, purpose, extra = {}) {
  const dom = await domSnapshot()
  const overflow = await overflowReport()
  const touch = await tinyTargets()
  const shot = await screenshot(name)
  check(`${LABEL}-${name}-无横向溢出`, overflow.scrollWidth === overflow.clientWidth && !overflow.overflow, JSON.stringify(overflow))
  check(`${LABEL}-${name}-触控≥44`, touch.length === 0, JSON.stringify(touch))
  manifest.screenshots.push({ name, ...shot, purpose, dom, overflow, touch, ...extra })
  return { dom, overflow, touch, shot }
}

const errors = []

try {
  // 1) 空态
  await goto(MAIN_AT)
  let { dom } = await finish('01-empty', '空态：没有因素选择/周计划/归因/体重，显式「暂无数据」与入口', {
    url: `${BASE}${pageUrl(MAIN_AT)}`,
    api: {
      factors: await api('/api/lifestyle/factors'),
      plans: await api(`/api/lifestyle/plans?at=${encodeURIComponent(MAIN_AT)}`),
      weights: await api('/api/lifestyle/weights?from=2026-11-23&to=2026-12-21'),
    },
  })
  check(`${LABEL}-空态`, dom.plan.includes('还没有本周计划') && dom.attribution.includes('还没有归因记录'), dom.plan)

  // 2) 选因素
  await click('[data-testid="fe07-factor-weight"]')
  await click('[data-testid="fe07-factor-weight-sufficient"]')
  await click('[data-testid="fe07-factor-position"]')
  await click('[data-testid="fe07-factor-position-insufficient"]')
  await click('[data-testid="fe07-save-factors"]')
  await waitNotice('已保存因素选择')
  await waitFor(`(document.querySelector('[data-testid="fe07-factor"]')?.textContent || '').includes('体重管理')`)
  const factorsApi = await api('/api/lifestyle/factors')
  ;({ dom } = await finish('02-factors-saved', '因素选择：自述 3 晚以上成为主攻，记录不足只观察', {
    api: { factors: factorsApi },
  }))
  check(
    `${LABEL}-因素保存`,
    factorsApi.status === 200 &&
      factorsApi.body?.selection?.primaryFactor === 'weight' &&
      dom.factor.includes('体重管理') &&
      dom.factor.includes('主攻'),
    JSON.stringify({ primary: factorsApi.body?.selection?.primaryFactor }),
  )
  check(`${LABEL}-无原生select`, (await bodyText()).length > 0 && !(await evaluate(`!!document.querySelector('select')`)), '页面仍含 select')

  // 3) 生成周计划
  await clickText('生成本周计划')
  await waitFor(`!!document.querySelector('[data-testid="fe07-task-weight-l1"]')`)
  const plansApi = await api(`/api/lifestyle/plans?at=${encodeURIComponent(MAIN_AT)}`)
  const plan = plansApi.body?.view?.plan
  ;({ dom } = await finish('03-plan-generated', '周计划：周一归一、2 件微任务（上限 3）、主攻/观察与理由', {
    api: { plans: plansApi },
  }))
  check(`${LABEL}-周计划`, plansApi.status === 200 && plan?.taskCount === 2 && dom.tasks.length <= 3, JSON.stringify({ taskCount: plan?.taskCount }))

  // 4) 锁定体重任务
  await clickText('锁定', '[data-testid="fe07-task-weight-l1"]')
  await waitFor(`(document.querySelector('[data-testid="fe07-task-weight-l1"]')?.textContent || '').includes('已锁定')`)
  ;({ dom } = await finish('04-task-locked', '锁定微任务：展示「已锁定 / 跨版本带入」', {
    api: { plans: await api(`/api/lifestyle/plans?at=${encodeURIComponent(MAIN_AT)}`) },
  }))
  check(`${LABEL}-锁定`, dom.plan.includes('已锁定') && dom.plan.includes('跨版本带入'), dom.plan.slice(0, 200))

  // 5) 三态打卡：给观察项打卡，保留主攻任务到提示环节
  await click('[data-testid="fe07-checkin-position-l1-done"]')
  await waitFor(`(document.body.innerText || '').includes('今天的记录：做到了')`)
  const checkinsApi = await api(`/api/lifestyle/checkins?at=${encodeURIComponent(MAIN_AT)}`)
  ;({ dom } = await finish('05-checkin-done', '三态打卡：做到 + 即时反馈（无设备数据只回「已记录」）', {
    api: { checkins: checkinsApi },
  }))
  check(`${LABEL}-打卡`, checkinsApi.status === 200 && dom.plan.includes('今天的记录：做到了'), dom.plan.slice(0, 180))

  // 6) 提示：主攻任务到点且未打卡 → delivered；同日第二次 → cap
  await click('[data-testid="fe07-tip-button"]')
  await waitFor(`!!document.querySelector('[data-testid="fe07-tip-result"]')`)
  const tipBody = await bodyText()
  ;({ dom } = await finish('06-tip-delivered', '提示：每日 ≤1、计入全局非安全类配额、只在应用内显示', {}))
  check(
    `${LABEL}-提示下发`,
    dom.tip.includes('应用内提示') && tipBody.includes('每天最多 1 条') && tipBody.includes('不是额外加一条'),
    dom.tip.slice(0, 200),
  )
  check(`${LABEL}-推送固定`, dom.tip.includes('not_configured'), dom.tip.slice(0, 200))

  await click('[data-testid="fe07-tip-button"]')
  await waitFor(`(document.querySelector('[data-testid="fe07-tip-result"]')?.textContent || '').includes('本次未下发')`)
  ;({ dom } = await finish('07-tip-daily-cap', '同一天第二次提示：lifestyle_daily_cap，不重复下发', {}))
  check(`${LABEL}-提示每日上限`, dom.tip.includes('今天已有生活方式提示'), dom.tip.slice(0, 200))
  check(`${LABEL}-抑制推送固定`, dom.tip.includes('not_configured'), dom.tip.slice(0, 200))

  // 7) 归因：真实执行段 + 样本缺失 → 只展示趋势
  await click('[data-testid="fe07-record-attribution"]')
  await waitFor(`!!document.querySelector('[data-testid="fe07-attr-card"]')`)
  const attributionsApi = await api('/api/lifestyle/attributions')
  const trend = attributionsApi.body?.attributions?.find((row) => row.conclusion === 'insufficient_sample')
  ;({ dom } = await finish('08-attribution-trend', '归因：样本缺失只展示趋势，固定「不构成因果结论」', {
    api: { attributions: attributionsApi },
  }))
  check(
    `${LABEL}-归因趋势`,
    trend?.sampleNights === null &&
      dom.attribution.includes('样本不足，只展示趋势') &&
      dom.attribution.includes('不构成因果结论'),
    JSON.stringify({ sample: trend?.sampleNights }),
  )

  // 8) 归因展示夹具
  const observed = await postApi('/api/lifestyle/attributions', {
    factor: 'position',
    weekStart: WEEK,
    periodStart: WEEK,
    periodEnd: WEEK,
    execution: {
      taskCount: 1,
      expectedTaskDays: 7,
      checkedCount: 6,
      doneCount: 5,
      alternativeCount: 1,
      notDoneCount: 0,
      completionRate: 0.857,
    },
    intermediateMetrics: { sideSleepRatio: 0.62 },
    resultMetrics: { ahi: 3.2, leakP95: 6 },
    sampleNights: 4,
    executionWeeks: 2,
    comparable: true,
    confounders: [],
    conclusion: 'observed',
    conclusionNote: '执行期侧卧占比上升，同期整夜 AHI 有变化；样本 4 晚，仅作观察记录。',
  })
  check(`${LABEL}-归因展示夹具写入`, observed.status === 200, JSON.stringify(observed.body).slice(0, 160))
  await reload()
  await waitFor(`(document.querySelector('[data-testid="fe07-attribution"]')?.textContent || '').includes('样本 4 晚')`)
  ;({ dom } = await finish('09-attribution-observed-fixture', '归因展示夹具（人工三段对照）：观察到变化 + 固定非因果；不代表疗效', {
    fixture: 'attributionObserved',
  }))
  check(`${LABEL}-归因观察到`, dom.attribution.includes('观察到变化') && dom.attribution.includes('不构成因果结论'), dom.attribution.slice(0, 160))

  // 9) 体重：手动录入 + 设备同步缺失
  await setInput('[data-testid="fe07-weight-date"]', WEEK)
  await setInput('[data-testid="fe07-weight-kg"]', '72.4')
  await click('[data-testid="fe07-save-weight"]')
  await waitNotice('已记录体重')
  await waitFor(`!!document.querySelector('[data-testid="fe07-weight-series"]')`)
  const wearable = await postApi('/api/lifestyle/weights', {
    measuredDate: '2026-12-20',
    weightKg: null,
    source: 'wearable',
  })
  check(`${LABEL}-设备同步缺失写入`, wearable.status === 200, JSON.stringify(wearable.body).slice(0, 160))
  await reload()
  await waitFor(`(document.querySelector('[data-testid="fe07-weight"]')?.textContent || '').includes('设备同步')`)
  const weightsApi = await api('/api/lifestyle/weights?from=2026-11-23&to=2026-12-21')
  ;({ dom } = await finish('10-weight-series', '体重：手动 72.4 kg 与设备同步缺失分开显示，缺失「暂无数据」', {
    api: { weights: weightsApi },
  }))
  check(
    `${LABEL}-体重`,
    dom.weight.includes('72.4 kg') &&
      dom.weight.includes('手动录入') &&
      dom.weight.includes('设备同步') &&
      dom.weight.includes('暂无数据') &&
      !dom.weight.includes('0.0 kg'),
    dom.weight.slice(0, 220),
  )

  // 10) 调整难度 → 恢复上一版
  await setInput('[data-testid="fe07-adjust-reason"]', '把难度调到 2 级，验证恢复上一版')
  await click('[data-testid="fe07-adjust-level-2"]')
  await clickText('保存调整')
  await waitNotice('已保存本周调整')
  await waitFor(`(document.querySelector('[data-testid="fe07-plan"]')?.textContent || '').includes('第 2 版')`)
  await finish('11-plan-adjusted', '计划调整：写入原因、revision 递增，锁定任务仍在', {
    api: { plans: await api(`/api/lifestyle/plans?at=${encodeURIComponent(MAIN_AT)}`) },
  })

  await click('[data-testid="fe07-restore"]')
  await waitNotice('已恢复所选版本')
  await waitFor(`(document.querySelector('[data-testid="fe07-plan"]')?.textContent || '').includes('第 3 版')`)
  const restoredPlans = await api(`/api/lifestyle/plans?at=${encodeURIComponent(MAIN_AT)}`)
  ;({ dom } = await finish('12-restore-previous', '恢复上一版：生成新 revision，锁定任务跨版本带入', {
    api: { plans: restoredPlans },
  }))
  check(
    `${LABEL}-恢复`,
    restoredPlans.body?.view?.plan?.revision === 3 &&
      (restoredPlans.body?.view?.lockedTaskKeys ?? []).length > 0 &&
      dom.plan.includes('已锁定'),
    JSON.stringify({ revision: restoredPlans.body?.view?.plan?.revision, locked: restoredPlans.body?.view?.lockedTaskKeys }),
  )

  // 11) 断签：12-25 四天无打卡 → 三选项 → 这次先不做落 ack
  await goto(INTERRUPT_AT)
  await waitFor(`!!document.querySelector('[data-testid="fe07-interrupt"][data-prompt-kind="interruption"]')`)
  ;({ dom } = await finish('13-interruption-prompt', '断签询问：只做一次 / 暂停一周 / 换个更小的任务，三项平级', {
    api: { checkins: await api(`/api/lifestyle/checkins?at=${encodeURIComponent(INTERRUPT_AT)}`) },
  }))
  check(
    `${LABEL}-断签三选项`,
    dom.interrupt.includes('这次先不做') && dom.interrupt.includes('暂停一周') && dom.interrupt.includes('换个更小的任务'),
    dom.interrupt.slice(0, 220),
  )
  await clickText('这次先不做')
  await waitNotice('本周不再询问')
  await finish('14-interruption-acked', '断签确认：interruption_skip 落库，本 revision 不再询问', {
    api: { checkins: await api(`/api/lifestyle/checkins?at=${encodeURIComponent(INTERRUPT_AT)}`) },
  })
  check(`${LABEL}-断签不再询问`, !(await evaluate(`!!document.querySelector('[data-testid="fe07-interrupt"]')`)), '断签卡仍在')

  // 12) 暂停计划 → 12-28 期末恢复询问 → 再暂停一周 ack
  await goto(MAIN_AT)
  await clickText('暂停计划')
  await waitNotice('计划状态已更新')
  await goto(PAUSE_AT)
  await waitFor(`!!document.querySelector('[data-testid="fe07-interrupt"][data-prompt-kind="pause_resume"]')`)
  ;({ dom } = await finish('15-pause-resume-prompt', '暂停到期恢复询问：只问一次，恢复计划 / 再暂停一周', {
    api: { checkins: await api(`/api/lifestyle/checkins?at=${encodeURIComponent(PAUSE_AT)}`) },
  }))
  check(`${LABEL}-恢复询问`, dom.interrupt.includes('再暂停一周') && dom.interrupt.includes('恢复计划'), dom.interrupt.slice(0, 200))
  await clickText('再暂停一周')
  await waitNotice('本周不再询问')
  await finish('16-pause-resume-acked', '恢复询问确认：pause_resume 落库，本 revision 不再重复', {})

  // 13) 恢复计划 → ended 只读
  await goto(MAIN_AT)
  await clickText('恢复计划')
  await waitNotice('计划状态已更新')
  await clickText('结束计划')
  await waitFor(`(document.body.innerText || '').includes('结束后内容、任务与打卡都会冻结')`)
  await clickText('确认结束')
  await waitFor(`!!document.querySelector('[data-testid="fe07-ended-banner"]')`)
  const endedPlans = await api(`/api/lifestyle/plans?at=${encodeURIComponent(MAIN_AT)}`)
  ;({ dom } = await finish('17-ended-readonly', 'ended 只读：内容/任务/打卡冻结，不渲染打卡、调整与恢复入口', {
    api: { plans: endedPlans },
  }))
  check(
    `${LABEL}-ended只读`,
    endedPlans.body?.view?.plan?.status === 'ended' &&
      dom.checkinButtons.length === 0 &&
      !dom.plan.includes('保存调整') &&
      !dom.plan.includes('版本恢复') &&
      dom.ended.includes('只能回看'),
    JSON.stringify({ status: endedPlans.body?.view?.plan?.status }),
  )

  // 14) 错误态：真实阻断 /api/lifestyle/*，重载后降级；解除后重试恢复
  await send('Network.setBlockedURLs', { urls: ['*/api/lifestyle/*'] })
  await send('Page.reload', { ignoreCache: true })
  await waitFor(`(document.body.innerText || '').includes('这次没加载出来')`)
  await applyFont()
  await finish('18-error-degraded', '错误态：阻断 /api/lifestyle/* 的真实网络失败，降级 + 重试，不显示半截结论', {})
  check(`${LABEL}-错误态`, (await bodyText()).includes('重试'), (await bodyText()).slice(0, 200))

  await send('Network.setBlockedURLs', { urls: [] })
  await clickText('重试')
  await waitFor(`!!document.querySelector('[data-testid="fe07-factor"]')`)
  ;({ dom } = await finish('19-error-recovered', '解除阻断后点「重试」恢复读取，ended 计划仍只读', {}))
  check(`${LABEL}-错误态恢复`, dom.factor.length > 0, dom.factor.slice(0, 120))

  const finalText = await bodyText()
  check(
    `${LABEL}-无空值`,
    !/undefined|NaN/.test(finalText) && !JSON.stringify(manifest.screenshots).includes('undefined'),
    finalText.slice(-200),
  )
} catch (error) {
  errors.push(error instanceof Error ? error.stack ?? error.message : String(error))
} finally {
  manifest.errors = errors
  manifest.generatedAt = new Date().toISOString()
  writeFileSync(join(EVID_DIR, `browser-${LABEL}.json`), `${JSON.stringify(manifest, null, 2)}\n`)
  ws.close()
  chrome.kill('SIGKILL')
}

if (errors.length > 0) {
  console.error(errors.join('\n'))
  process.exit(1)
}
console.log(
  `${LABEL}: ${manifest.screenshots.length} 张截图；${checks.filter((item) => item.ok).length}/${checks.length} 项断言通过`,
)
