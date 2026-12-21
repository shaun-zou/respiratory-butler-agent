/**
 * M2-2 FE-06 浏览器证据重拍脚本。
 *
 * 场景来源：
 * - 真实接口：01–07 直接对 dev server 的 `POST /api/reports/followup` 发请求（真实种子 30 夜）；
 * - mock 响应：08（500）、09（403，响应体取自 fixtures.json 里真实接口的返回值）、
 *   10（网络失败，fetch reject）——只替换响应，不改组件逻辑，追溯文档已标注「mock」。
 *
 * 运行（先启动 `npm run dev`，再在仓库根目录）：
 *   node docs/m2/fe-06/capture-browser.mjs
 *
 * 产物：docs/m2/fe-06/*.png、*.json 与 evidence.json（入库）。
 */

import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as sleep } from 'node:timers/promises'

const OUT = dirname(fileURLToPath(import.meta.url))
const FIXTURES = JSON.parse(readFileSync(join(OUT, 'fixtures.json'), 'utf8'))
const BASE = process.env.FE06_BASE_URL ?? 'http://127.0.0.1:3106'
const CHROME = '/opt/google/chrome/chrome'
const PORT = 9226
const PROFILE = '/tmp/chrome-fe06-profile'

mkdirSync(OUT, { recursive: true })
rmSync(PROFILE, { recursive: true, force: true })

const chrome = spawn(
  CHROME,
  [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    // 本机有 http_proxy 环境变量：显式直连，避免 127.0.0.1 被代理转发后拒连
    '--no-proxy-server',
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

/** 记录追问请求：真实证据里用于证明「候选卡 action 原样回填」 */
function instrumentScript() {
  return `(() => {
    window.__fe06 = [];
    const orig = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : (input && input.url) || '';
      const res = await orig(input, init);
      if (url.includes('/api/reports/followup')) {
        let body = null;
        try { body = await res.clone().json(); } catch {}
        let request = null;
        try { request = init && init.body ? JSON.parse(init.body) : null; } catch {}
        window.__fe06.push({ request, status: res.status, body });
      }
      return res;
    };
  })();`
}

/** 错误态 mock：响应体取自真实接口（fixtures.json），只替换状态码 */
function mockErrorScript(status, body) {
  return `(() => {
    const orig = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const url = typeof input === 'string' ? input : (input && input.url) || '';
      if (!url.includes('/api/reports/followup')) return orig(input, init);
      return Promise.resolve(new Response(${JSON.stringify(JSON.stringify(body))}, {
        status: ${status},
        headers: { 'content-type': 'application/json' },
      }));
    };
  })();`
}

function mockNetworkScript() {
  return `(() => {
    const orig = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const url = typeof input === 'string' ? input : (input && input.url) || '';
      if (url.includes('/api/reports/followup')) return Promise.reject(new TypeError('mock network failure'));
      return orig(input, init);
    };
  })();`
}

const evidence = []

async function openReports({ width, height = 1000, font150 = false, scripts = [] }) {
  await send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: true,
  })

  const ids = []
  for (const source of scripts) {
    const added = await send('Page.addScriptToEvaluateOnNewDocument', { source })
    ids.push(added.identifier)
  }

  const loaded = waitEvent('Page.loadEventFired')
  await send('Page.navigate', { url: `${BASE}/reports?fe06=${Date.now()}` })
  await loaded
  // 每个场景用独立会话：清掉会话标识后重载，避免上一次追问的锚点/轮数串场
  await evaluate("sessionStorage.clear()")
  const reloaded = waitEvent('Page.loadEventFired')
  await send('Page.reload')
  await reloaded
  await sleep(1800)
  if (font150) {
    await evaluate("document.documentElement.style.fontSize = '150%'")
    await sleep(400)
  }
  return ids
}

async function closeScripts(ids) {
  for (const identifier of ids) {
    await send('Page.removeScriptToEvaluateOnNewDocument', { identifier })
  }
}

async function ask(question) {
  const before = await evaluate(
    "document.querySelector('[aria-label=\"报告内追问\"]').innerText",
  )
  await evaluate(`(() => {
    const input = document.querySelector('[aria-label="在报告里追问"]');
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(input, ${JSON.stringify(question)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`)
  await evaluate("document.querySelector('form button[type=\"submit\"]').click()")
  // 等本次请求的结果落到界面（回答、候选卡或错误态）
  for (let i = 0; i < 80; i += 1) {
    const state = await evaluate(`(() => {
      const card = document.querySelector('[aria-label="报告内追问"]');
      if (!card) return { changed: false, done: false };
      return { changed: card.innerText !== ${JSON.stringify(before)}, done: !card.innerText.includes('正在读报告') };
    })()`)
    if (state.changed && state.done) break
    await sleep(250)
  }
  await sleep(500)
}

function metricsScript() {
  return `(() => {
    const card = document.querySelector('[aria-label="报告内追问"]');
    const lead = card ? card.querySelector('div.mt-3 > p.text-body-sm.text-ink-900') : null;
    const candidates = card ? [...card.querySelectorAll('ul button')] : [];
    const clickables = [...document.querySelectorAll('a,button,input')].map((el) => {
      const r = el.getBoundingClientRect();
      return { text: (el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 24), w: Math.round(r.width), h: Math.round(r.height) };
    });
    const rect = card ? card.getBoundingClientRect() : null;
    return {
      viewportWidth: window.innerWidth,
      docScrollWidth: document.documentElement.scrollWidth,
      horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
      card: rect ? { left: Math.round(rect.left), right: Math.round(rect.right), width: Math.round(rect.width), text: card.innerText } : null,
      leadLength: lead ? lead.innerText.trim().length : null,
      candidatesShown: candidates.length,
      candidateLabels: candidates.map((b) => (b.textContent || '').trim()),
      bodyHasMonthly: document.body.innerText.includes('月报'),
      bodyHas30Days: document.body.innerText.includes('30 天'),
      bodyHasUndefined: document.body.innerText.includes('undefined'),
      bodyHasPercentile: /P25|P50|P75/.test(document.body.innerText),
      bodyHasAnswer: document.body.innerText.includes('KB-0201'),
      tinyTargets: clickables.filter((c) => c.w > 0 && c.h > 0 && (c.h < 44 || c.w < 44)),
      posts: window.__fe06 ?? [],
    };
  })()`
}

async function capture(name, { width, font150 = false, mode = 'real', scripts = [], flow }) {
  const ids = await openReports({ width, font150, scripts })
  if (flow) await flow()
  const metrics = await evaluate(metricsScript())
  const shot = await send('Page.captureScreenshot', {
    format: 'png',
    fromSurface: true,
    captureBeyondViewport: true,
  })
  writeFileSync(join(OUT, `${name}.png`), Buffer.from(shot.data, 'base64'))
  writeFileSync(join(OUT, `${name}.json`), `${JSON.stringify(metrics, null, 2)}\n`)
  await closeScripts(ids)

  const record = {
    name,
    width,
    font150,
    mode,
    horizontalOverflow: metrics.horizontalOverflow,
    docScrollWidth: metrics.docScrollWidth,
    cardWidth: metrics.card?.width ?? null,
    cardText: metrics.card?.text ?? null,
    leadLength: metrics.leadLength,
    candidatesShown: metrics.candidatesShown,
    candidateLabels: metrics.candidateLabels,
    bodyHasMonthly: metrics.bodyHasMonthly,
    bodyHas30Days: metrics.bodyHas30Days,
    bodyHasUndefined: metrics.bodyHasUndefined,
    bodyHasPercentile: metrics.bodyHasPercentile,
    bodyHasAnswer: metrics.bodyHasAnswer,
    tinyTargets: metrics.tinyTargets,
    posts: metrics.posts.map((p) => ({ status: p.status, action: p.request?.action ?? null, question: p.request?.question ?? null, followupId: p.request?.followupId ?? null })),
  }
  evidence.push(record)
  return record
}

// 01 入口：390 宽，仅展示入口，不发请求
await capture('01-entry-390', { width: 390 })

// 02 指标追问：390 宽，回答首段 + 回到原指标
await capture('02-answer-390', {
  width: 390,
  scripts: [instrumentScript()],
  flow: async () => {
    await ask('AHI 是什么意思')
  },
})

// 03 指标追问：320 宽
await capture('03-answer-320', {
  width: 320,
  scripts: [instrumentScript()],
  flow: async () => {
    await ask('AHI 是什么意思')
  },
})

// 04 指标追问：320 宽 + 1.5 倍字号
await capture('04-answer-320-font150', {
  width: 320,
  font150: true,
  scripts: [instrumentScript()],
  flow: async () => {
    await ask('AHI 是什么意思')
  },
})

// 05 连续两轮未解决：候选卡单屏 ≤2 张
await capture('05-candidates-390', {
  width: 390,
  scripts: [instrumentScript()],
  flow: async () => {
    await ask('今晚吃什么')
    await ask('明天下雨吗')
  },
})

// 06 候选动作回填：点「找人工」→ 已记下 + 落点
await capture('06-action-backfill-390', {
  width: 390,
  scripts: [instrumentScript()],
  flow: async () => {
    await ask('今晚吃什么')
    await ask('明天下雨吗')
    await evaluate(`(() => {
      const card = document.querySelector('[aria-label="报告内追问"]');
      const target = [...card.querySelectorAll('ul button')].find((b) => (b.textContent || '').includes('找人工'));
      target.click();
      return true;
    })()`)
    for (let i = 0; i < 40; i += 1) {
      const done = await evaluate(
        "document.querySelector('[aria-label=\"报告内追问\"]').innerText.includes('已记下')",
      )
      if (done) break
      await sleep(250)
    }
    await sleep(600)
  },
})

// 07 同轮重复请求：同一句再问一次 → duplicate 提示，轮数不变
await capture('07-duplicate-390', {
  width: 390,
  scripts: [instrumentScript()],
  flow: async () => {
    await ask('AHI 是什么意思')
    await ask('AHI 是什么意思')
  },
})

// 08 错误态 500（mock：真实接口不产生 500）
await capture('08-error-500-390', {
  width: 390,
  mode: 'mock-error-500',
  scripts: [instrumentScript(), mockErrorScript(500, { error: 'internal_error' })],
  flow: async () => {
    await ask('AHI 是什么意思')
  },
})

// 09 错误态 403（mock：响应体取自 fixtures.json 的真实 403 返回）
await capture('09-error-403-320-font150', {
  width: 320,
  font150: true,
  mode: 'mock-error-403',
  scripts: [instrumentScript(), mockErrorScript(403, FIXTURES.errors.deviceNotOwned.body)],
  flow: async () => {
    await ask('AHI 是什么意思')
  },
})

// 10 网络失败（mock：fetch reject）
await capture('10-error-network-320', {
  width: 320,
  mode: 'mock-network',
  scripts: [instrumentScript(), mockNetworkScript()],
  flow: async () => {
    await ask('AHI 是什么意思')
  },
})

// 11 候选卡：320 宽 + 1.5 倍字号（单屏仍 ≤2 张）
await capture('11-candidates-320-font150', {
  width: 320,
  font150: true,
  scripts: [instrumentScript()],
  flow: async () => {
    await ask('今晚吃什么')
    await ask('明天下雨吗')
  },
})

// 12 动作回填：320 宽，点「看趋势」
await capture('12-action-backfill-320', {
  width: 320,
  scripts: [instrumentScript()],
  flow: async () => {
    await ask('今晚吃什么')
    await ask('明天会下雨吗')
    await evaluate(`(() => {
      const card = document.querySelector('[aria-label="报告内追问"]');
      const target = [...card.querySelectorAll('ul button')].find((b) => (b.textContent || '').includes('看趋势'));
      target.click();
      return true;
    })()`)
    for (let i = 0; i < 40; i += 1) {
      const done = await evaluate(
        "document.querySelector('[aria-label=\"报告内追问\"]').innerText.includes('已记下')",
      )
      if (done) break
      await sleep(250)
    }
    await sleep(600)
  },
})

// 13 人群追问：周报位只显示服务端文案，不出现人群分位
await capture('13-population-390', {
  width: 390,
  scripts: [instrumentScript()],
  flow: async () => {
    await ask('我和同龄人比怎么样')
  },
})

const byName = (prefix) => evidence.find((e) => e.name.startsWith(prefix))
const failures = []
for (const e of evidence) {
  if (e.horizontalOverflow) failures.push(`${e.name}: 横向溢出`)
  if (e.bodyHasMonthly || e.bodyHas30Days) failures.push(`${e.name}: 出现月报 / 30 天`)
  if (e.bodyHasUndefined) failures.push(`${e.name}: 出现 undefined`)
  if (e.bodyHasPercentile) failures.push(`${e.name}: 周报位出现人群分位`)
  if (e.tinyTargets.length > 0) failures.push(`${e.name}: 可点元素不足 44pt ${JSON.stringify(e.tinyTargets)}`)
  if (e.candidatesShown > 2) failures.push(`${e.name}: 单屏候选卡超过 2 张`)
  if (e.leadLength !== null && e.leadLength > 120) failures.push(`${e.name}: 回答首段超过 120 字（${e.leadLength}）`)
}

const entry = byName('01-')
if (!entry?.cardText?.includes('报告内追问')) failures.push('01: 入口未渲染')
const answer = byName('02-')
if (!answer?.cardText?.includes('回到原指标')) failures.push('02: 缺少回到原指标')
if (!answer?.posts.some((p) => p.status === 200 && p.question)) failures.push('02: 未走真实追问接口')
const candidates = byName('05-')
if (candidates?.candidatesShown !== 2) failures.push('05: 候选卡不是 2 张')
if (!candidates?.cardText?.includes('换一批建议')) failures.push('05: 缺少换一批建议')
const action = byName('06-')
if (!action?.posts.some((p) => p.action === 'handoff')) failures.push('06: 动作回填未带 action=handoff')
if (!action?.cardText?.includes('已记下你要「找人工」')) failures.push('06: 动作回填无提示')
const duplicate = byName('07-')
if (!duplicate?.cardText?.includes('这一轮刚才已经问过')) failures.push('07: 未提示重复请求')
if (duplicate?.posts.filter((p) => p.status === 200).length !== 2) failures.push('07: 期望两次 200 响应')
for (const prefix of ['08-', '09-', '10-']) {
  const e = byName(prefix)
  if (e?.bodyHasAnswer) failures.push(`${prefix}: 错误态出现了回答文本（伪造回答）`)
  if (!e?.cardText?.includes('重试') && !e?.cardText?.includes('转人工')) {
    failures.push(`${prefix}: 错误态没有可恢复出口`)
  }
}

const candidates320 = byName('11-')
if (candidates320?.candidatesShown !== 2) failures.push('11: 320 + 1.5 倍字号下候选卡不是 2 张')
const action320 = byName('12-')
if (!action320?.posts.some((p) => p.action === 'view_trend')) failures.push('12: 动作回填未带 action=view_trend')
if (!action320?.cardText?.includes('已记下你要「看趋势」')) failures.push('12: 动作回填无提示')
const population = byName('13-')
if (!population?.cardText?.includes('暂无可靠人群参照')) failures.push('13: 人群追问缺少降级文案')
if (population?.bodyHasPercentile) failures.push('13: 周报位出现了人群分位')

writeFileSync(
  join(OUT, 'evidence.json'),
  `${JSON.stringify({ fixturesMeta: FIXTURES.meta, generatedAt: new Date().toISOString(), evidence }, null, 2)}\n`,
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
      leadLength: e.leadLength,
      candidatesShown: e.candidatesShown,
      posts: e.posts,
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
console.log('证据校验通过：无溢出、无 undefined、无分位、候选 ≤2、首段 ≤120 字、错误态无伪造回答')
