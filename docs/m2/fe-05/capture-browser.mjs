/**
 * M2-2 FE-05 浏览器证据重拍脚本（P1-1 / P2-1）。
 *
 * - 01–03：真实接口（/api/reports/weekly/comparison?surface=weekly）；
 * - 04–08：浏览器层注入 docs/m2/fe-05/fixtures.json 的契约夹具（mock 响应），
 *   夹具由 build-fixtures.ts 用 BE-03 同一构建函数生成，不是手写 payload；
 * - 08 单独模拟对比接口失败，验证只降级本卡。
 *
 * 运行（先启动 `npm run dev`，再在仓库根目录）：
 *   node docs/m2/fe-05/capture-browser.mjs
 *
 * 产物：docs/m2/fe-05/*.png 与 evidence.json（入库）。
 */

import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as sleep } from 'node:timers/promises'

const OUT = dirname(fileURLToPath(import.meta.url))
const FIXTURES = JSON.parse(readFileSync(join(OUT, 'fixtures.json'), 'utf8'))
const BASE = process.env.FE05_BASE_URL ?? 'http://localhost:3000'
const CHROME = '/opt/google/chrome/chrome'
const PORT = 9223
const PROFILE = '/tmp/chrome-fe05-profile'

mkdirSync(OUT, { recursive: true })
rmSync(PROFILE, { recursive: true, force: true })

const chrome = spawn(
  CHROME,
  [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${PROFILE}`,
    'about:blank',
  ],
  { stdio: 'ignore' },
)

async function waitDevtools() {
  for (let i = 0; i < 100; i += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/list`)
      const list = await res.json()
      if (list[0]?.webSocketDebuggerUrl) return list[0].webSocketDebuggerUrl
    } catch {
      // 等 Chrome 启动
    }
    await sleep(200)
  }
  throw new Error('DevTools 未就绪')
}

const ws = new WebSocket(await waitDevtools())
await new Promise((res, rej) => {
  ws.onopen = res
  ws.onerror = rej
})

let seq = 0
const pending = new Map()
const eventWaiters = new Map()
ws.onmessage = (event) => {
  const msg = JSON.parse(event.data)
  if (msg.id && pending.has(msg.id)) {
    const { res, rej } = pending.get(msg.id)
    pending.delete(msg.id)
    if (msg.error) rej(new Error(JSON.stringify(msg.error)))
    else res(msg.result)
    return
  }
  const waiter = eventWaiters.get(msg.method)
  if (waiter) {
    eventWaiters.delete(msg.method)
    waiter(msg.params)
  }
}

function send(method, params = {}) {
  return new Promise((res, rej) => {
    const id = ++seq
    pending.set(id, { res, rej })
    ws.send(JSON.stringify({ id, method, params }))
  })
}

function waitEvent(method, timeoutMs = 60000) {
  return new Promise((res, rej) => {
    const timer = setTimeout(() => {
      eventWaiters.delete(method)
      rej(new Error(`等待 ${method} 超时`))
    }, timeoutMs)
    eventWaiters.set(method, (params) => {
      clearTimeout(timer)
      res(params)
    })
  })
}

await send('Page.enable')
await send('Runtime.enable')

async function evaluate(expression) {
  const result = await send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
  })
  if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails))
  return result.result.value
}

function mockScript(fixture) {
  return `(() => {
    const MOCK = ${JSON.stringify(fixture)};
    const original = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const url = typeof input === 'string' ? input : (input && input.url) || '';
      if (url.includes('/api/reports/weekly/comparison')) {
        return Promise.resolve(new Response(JSON.stringify(MOCK), { status: 200, headers: { 'content-type': 'application/json' } }));
      }
      return original(input, init);
    };
  })();`
}

function rejectScript() {
  return `(() => {
    const original = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const url = typeof input === 'string' ? input : (input && input.url) || '';
      if (url.includes('/api/reports/weekly/comparison')) return Promise.reject(new TypeError('mock failure'));
      return original(input, init);
    };
  })();`
}

const evidence = []

async function scenario({
  name,
  width,
  height = 900,
  font150 = false,
  mode = 'real',
  fixture = null,
  rejectComparison = false,
}) {
  await send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: true,
  })

  let scriptId = null
  if (mode === 'mock-fixture' || rejectComparison) {
    const added = await send('Page.addScriptToEvaluateOnNewDocument', {
      source: rejectComparison ? rejectScript() : mockScript(fixture),
    })
    scriptId = added.identifier
  }

  const loaded = waitEvent('Page.loadEventFired')
  await send('Page.navigate', { url: `${BASE}/reports?fe05=${Date.now()}` })
  await loaded
  await sleep(2200)

  if (font150) {
    await evaluate("document.documentElement.style.fontSize = '150%'")
    await sleep(400)
  }

  const metrics = await evaluate(`(() => {
    const card = document.querySelector('[aria-label="对比基线"]');
    const clickables = [...document.querySelectorAll('a,button')].map((el) => {
      const r = el.getBoundingClientRect();
      return { text: (el.textContent || '').trim().slice(0, 20), w: Math.round(r.width), h: Math.round(r.height) };
    });
    const cardRect = card ? card.getBoundingClientRect() : null;
    return {
      viewportWidth: window.innerWidth,
      docScrollWidth: document.documentElement.scrollWidth,
      bodyScrollWidth: document.body.scrollWidth,
      horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
      card: cardRect ? { left: Math.round(cardRect.left), right: Math.round(cardRect.right), width: Math.round(cardRect.width), text: card.innerText } : null,
      bodyHasMonthly: document.body.innerText.includes('月报'),
      bodyHas30Days: document.body.innerText.includes('30 天'),
      bodyHasUndefined: document.body.innerText.includes('undefined'),
      tinyTargets: clickables.filter((c) => c.w > 0 && c.h > 0 && (c.h < 44 || c.w < 44)),
      bodyText: document.body.innerText,
    };
  })()`)

  const shot = await send('Page.captureScreenshot', {
    format: 'png',
    fromSurface: true,
    captureBeyondViewport: true,
  })
  writeFileSync(join(OUT, `${name}.png`), Buffer.from(shot.data, 'base64'))

  if (scriptId) {
    await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: scriptId })
  }

  const record = {
    name,
    width,
    font150,
    mode,
    fixture: mode === 'mock-fixture' ? fixtureKey : null,
    ...metrics,
  }
  evidence.push(record)
  return record
}

let fixtureKey = null
async function scenarioWithFixture({ fixture: key, ...rest }) {
  fixtureKey = key
  return scenario({ ...rest, mode: 'mock-fixture', fixture: FIXTURES[key] })
}

await scenario({ name: '01-weekly-390', width: 390 })
await scenario({ name: '02-weekly-320', width: 320 })
await scenario({ name: '03-weekly-320-font150', width: 320, font150: true })
await scenarioWithFixture({ name: '04-weekly-390-source-unavailable', width: 390, fixture: 'sourceUnavailable' })
await scenarioWithFixture({
  name: '05-weekly-320-font150-sample-below-threshold',
  width: 320,
  font150: true,
  fixture: 'sampleBelowThreshold',
})
await scenarioWithFixture({ name: '06-weekly-390-population-available', width: 390, fixture: 'available' })
await scenarioWithFixture({ name: '07-weekly-390-missing-data', width: 390, fixture: 'missing' })
await scenario({
  name: '08-weekly-320-font150-comparison-error',
  width: 320,
  font150: true,
  mode: 'mock-reject',
  rejectComparison: true,
})

const available = evidence.find((e) => e.name.startsWith('06-'))
const missing = evidence.find((e) => e.name.startsWith('07-'))
const failures = []
for (const e of evidence) {
  if (e.horizontalOverflow) failures.push(`${e.name}: 横向溢出`)
  if (e.bodyHasMonthly || e.bodyHas30Days) failures.push(`${e.name}: 出现月报 / 30 天`)
  if (e.bodyHasUndefined) failures.push(`${e.name}: 出现 undefined`)
  if (e.tinyTargets.length > 0) failures.push(`${e.name}: 可点元素不足 44pt`)
}
if (!available?.card?.text.includes('近 11 晚平均使用时长 7 小时 14 分')) {
  failures.push('06: 人群卡片缺少自洽的 11 晚平均文案')
}
if (!available?.card?.text.includes('人群 P25 5 小时 · P50 6 小时 · P75 7 小时')) {
  failures.push('06: 人群分位与当前值不一致或缺失')
}
if (!available?.card?.text.includes('P75 以上')) failures.push('06: 区间位置缺失')
if (!missing?.card?.text.includes('—（暂无数据）')) failures.push('07: 缺失态未显示暂无数据')

writeFileSync(
  join(OUT, 'evidence.json'),
  `${JSON.stringify({ fixturesMeta: FIXTURES.meta, evidence }, null, 2)}\n`,
)

console.log(
  JSON.stringify(
    evidence.map((e) => ({
      name: e.name,
      mode: e.mode,
      width: e.width,
      font150: e.font150,
      horizontalOverflow: e.horizontalOverflow,
      docScrollWidth: e.docScrollWidth,
      cardWidth: e.card?.width,
      bodyHasMonthly: e.bodyHasMonthly,
      bodyHas30Days: e.bodyHas30Days,
      bodyHasUndefined: e.bodyHasUndefined,
      tinyTargets: e.tinyTargets,
    })),
    null,
    2,
  ),
)

ws.close()
chrome.kill('SIGKILL')

if (failures.length > 0) {
  console.error('证据校验失败：', failures)
  process.exit(1)
}
console.log('证据校验通过：无溢出、无 undefined、无月报入口、触控均 ≥44pt')
