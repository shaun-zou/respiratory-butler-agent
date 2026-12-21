/**
 * FE-03 真实浏览器证据（M2-3；AC-20a 主、AC-18 部分）。
 *
 * 用真实 Chrome（CDP）在 390 / 320 / 320 + 1.5 倍字号下核对：
 * 强度切换、自定义窗口、关闭自定义、夜间底线提示、一键回默认、保存后即时生效。
 * 只操作真实页面与真实接口，不 mock；截图与 JSON 证据落在 docs/m2/fe-03/。
 *
 * 用法（先启动服务）：FE03_BASE=http://127.0.0.1:3000 node scripts/fe-03-screenshots.mjs
 * 证据专用 `?at=` 参数只把只读 GET 的判定时刻固定下来，便于夜间/日间对照，不改变保存与判定。
 */

import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const BASE = process.env.FE03_BASE ?? 'http://127.0.0.1:3000'
const OUT_DIR = 'docs/m2/fe-03'
const SHOT_DIR = join(OUT_DIR, 'screenshots')
const EVID_DIR = join(OUT_DIR, 'evidence')
const DEBUG_PORT = Number(process.env.FE03_CDP_PORT ?? 9333)
const CHROME = process.env.CHROME_BIN ?? '/opt/google/chrome/chrome'

const NIGHT_AT = '2026-12-21T23:45:00+08:00'
const DAY_AT = '2026-12-21T17:00:00+08:00'
const PAGE = '/settings/reminders'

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
    `--user-data-dir=/tmp/fe03-chrome-${process.pid}`,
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
const target = list.find((t) => t.type === 'page')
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

async function goto(path, width, fontScale = 100) {
  await send('Emulation.setDeviceMetricsOverride', {
    width,
    height: 900,
    deviceScaleFactor: 2,
    mobile: true,
    screenWidth: width,
    screenHeight: 900,
  })
  await send('Page.navigate', { url: `${BASE}${path}` })
  await waitFor(`!!document.querySelector('[data-testid="fe03-effective-summary"]')`)
  await sleep(500)
  if (fontScale !== 100) {
    await evaluate(`document.documentElement.style.fontSize='${fontScale}%'`)
    await sleep(400)
  }
}

async function waitFor(expression, tries = 80) {
  for (let i = 0; i < tries; i += 1) {
    try {
      if (await evaluate(expression)) return
    } catch {
      /* 页面还在导航 */
    }
    await sleep(250)
  }
  const body = await evaluate(`document.body?.innerText?.slice(0, 800) ?? ''`).catch(() => '')
  throw new Error(`等待超时：${expression}\n${body}`)
}

async function text(selector) {
  return evaluate(
    `(document.querySelector(${JSON.stringify(selector)})?.textContent ?? '').replace(/\\s+/g, ' ').trim()`,
  )
}

async function snapshotDom() {
  return evaluate(`(() => {
    const pick = (id) => (document.querySelector('[data-testid="' + id + '"]')?.textContent || '').replace(/\\s+/g, ' ').trim();
    return {
      summary: pick('fe03-effective-summary'),
      remaining: pick('fe03-remaining'),
      urgentRemaining: pick('fe03-urgent-remaining'),
      at: pick('fe03-at'),
      quietState: pick('fe03-quiet-state'),
      quietReview: pick('fe03-quiet-review'),
      quietOff: pick('fe03-quiet-off'),
      baseline: pick('fe03-night-baseline'),
      notice: (document.querySelector('[aria-live="polite"]')?.textContent || '').replace(/\\s+/g, ' ').trim(),
      checkboxes: Array.from(document.querySelectorAll('[data-testid="fe03-custom-toggle"]')).map((el) => el.checked),
    };
  })()`)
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
  const file = join(SHOT_DIR, `${name}.png`)
  writeFileSync(file, Buffer.from(shot.data, 'base64'))
  return { file, width, height }
}

async function click(testId) {
  await evaluate(`document.querySelector('[data-testid="${testId}"]')?.click(); true`)
  await sleep(250)
}

async function setInput(testId, value) {
  const ok = await evaluate(`(() => {
    const el = document.querySelector('[data-testid="${testId}"]');
    if (!el) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return el.value;
  })()`)
  await sleep(200)
  return ok
}

async function waitNotice(needle) {
  await waitFor(
    `(document.querySelector('[aria-live="polite"]')?.textContent || '').includes(${JSON.stringify(needle)})`,
  )
  await sleep(500)
}

async function save(reason) {
  await setInput('fe03-reason', reason)
  const disabled = await evaluate(`document.querySelector('[data-testid="fe03-save"]')?.disabled ?? true`)
  check(`save-enabled-${reason}`, disabled === false, `保存按钮 disabled=${disabled}`)
  await click('fe03-save')
  await waitNotice('已保存')
}

async function apiQuota(at) {
  const res = await fetch(`${BASE}/api/reminders/quota?at=${encodeURIComponent(at)}`)
  if (!res.ok) throw new Error(`GET quota ${res.status}`)
  const data = await res.json()
  return {
    at: data.at,
    policy: {
      intensity: data.policy?.intensity ?? null,
      dailyCap: data.policy?.dailyCap ?? null,
      quietWindow: data.policy?.quietWindow ?? null,
      quietEnabled: data.policy?.quietEnabled ?? null,
      quietSource: data.policy?.quietSource ?? null,
      nightWindow: data.policy?.nightWindow ?? null,
    },
    quiet: {
      start: data.quiet?.start ?? null,
      end: data.quiet?.end ?? null,
      enabled: data.quiet?.enabled ?? null,
      source: data.quiet?.source ?? null,
      active: data.quiet?.active ?? null,
      nextResumeAt: data.quiet?.nextResumeAt ?? null,
      label: data.quiet?.label ?? null,
    },
    counts: data.counts ?? null,
    remaining: data.remaining ?? null,
    urgentRemaining: data.urgentRemaining ?? null,
    push: data.push ?? null,
  }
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
      scrollWidth: doc.scrollWidth,
      clientWidth: doc.clientWidth,
      innerWidth: window.innerWidth,
      overflow: doc.scrollWidth > doc.clientWidth + 1,
      offenders,
    };
  })()`)
}

const manifest = {
  kind: 'FE-03 真实浏览器证据',
  baseUrl: BASE,
  generatedAt: new Date().toISOString(),
  browser: 'headless Chrome via CDP（真实页面 + 真实接口，无 mock）',
  fixtures: {
    nightAt: NIGHT_AT,
    dayAt: DAY_AT,
    note: '页面证据专用 ?at= 只固定只读 GET 的判定时刻；保存仍写真实 profile。',
  },
  screenshots: [],
  checks,
  consoleErrors,
}

function recordShot(meta) {
  manifest.screenshots.push(meta)
}

async function shotOf(name) {
  const shot = await screenshot(name)
  return { file: shot.file, width: shot.width, height: shot.height }
}

try {
  // 1) 390 宽：夜里 23:45，默认设置（夜间底线生效）
  await goto(`${PAGE}?at=${encodeURIComponent(NIGHT_AT)}`, 390)
  let dom = await snapshotDom()
  let api = await apiQuota(NIGHT_AT)
  check('390-夜间底线可见', (await text('[data-testid="fe03-night-baseline"]')).includes('不可关闭'), dom.baseline)
  check('390-夜间静默生效', dom.quietState.includes('当前处于静默'), dom.quietState)
  check('390-夜间数值与接口一致', dom.at.includes('23:45') && api.quiet.active === true, JSON.stringify({ at: dom.at, api }))
  recordShot({
    ...(await shotOf('390-night-default')),
    viewport: 390,
    fontScale: 100,
    url: `${BASE}${PAGE}?at=${encodeURIComponent(NIGHT_AT)}`,
    purpose: '390 宽：夜间 23:45 默认设置，夜间安全底线与静默状态',
    dom,
    api,
  })

  // 2) 320 宽：同一时刻
  await goto(`${PAGE}?at=${encodeURIComponent(NIGHT_AT)}`, 320)
  dom = await snapshotDom()
  api = await apiQuota(NIGHT_AT)
  const overflow320 = await overflowReport()
  check('320-无横向溢出', overflow320.overflow === false, JSON.stringify(overflow320))
  check('320-夜间底线可见', (await text('[data-testid="fe03-night-baseline"]')).includes('23:30–07:00'), dom.baseline)
  recordShot({
    ...(await shotOf('320-night-default')),
    viewport: 320,
    fontScale: 100,
    url: `${BASE}${PAGE}?at=${encodeURIComponent(NIGHT_AT)}`,
    purpose: '320 宽：夜间 23:45 默认设置，无横向溢出',
    dom,
    api,
    overflow: overflow320,
  })

  // 3) 320 宽 + 1.5 倍字号
  await goto(`${PAGE}?at=${encodeURIComponent(NIGHT_AT)}`, 320, 150)
  dom = await snapshotDom()
  const overflow320x15 = await overflowReport()
  check('320x1.5-无横向溢出', overflow320x15.overflow === false, JSON.stringify(overflow320x15))
  check('320x1.5-夜间底线可见', dom.baseline.includes('23:30–07:00'), dom.baseline)
  recordShot({
    ...(await shotOf('320-1.5x-night-default')),
    viewport: 320,
    fontScale: 150,
    url: `${BASE}${PAGE}?at=${encodeURIComponent(NIGHT_AT)}`,
    purpose: '320 宽 + 1.5 倍字号：夜间底线与控件不横向溢出',
    dom,
    api: await apiQuota(NIGHT_AT),
    overflow: overflow320x15,
  })

  // 4) 390 宽：日间 17:00，切强度并保存（即时生效）
  await goto(`${PAGE}?at=${encodeURIComponent(DAY_AT)}`, 390)
  await click('fe03-intensity-low')
  await save('FE-03 证据：切到少一些')
  dom = await snapshotDom()
  api = await apiQuota(DAY_AT)
  check('强度切换-即时生效', dom.summary.includes('强度 少一些') && api.policy.intensity === 'low', JSON.stringify({ summary: dom.summary, policy: api.policy }))
  check('强度切换-上限同步', dom.summary.includes('每日最多 1 条') && api.policy.dailyCap === 1, dom.summary)
  recordShot({
    ...(await shotOf('390-intensity-low-saved')),
    viewport: 390,
    fontScale: 100,
    url: `${BASE}${PAGE}?at=${encodeURIComponent(DAY_AT)}`,
    purpose: '390 宽：切到「少一些」并保存，当前生效摘要与接口同步',
    dom,
    api,
  })

  // 5) 自定义 16:00–18:00（2 小时）：加严 + 不足 5 小时说明不打架
  const enabled = (await snapshotDom()).checkboxes[0]
  if (!enabled) await click('fe03-custom-toggle')
  await setInput('fe03-quiet-start', '16:00')
  await setInput('fe03-quiet-end', '18:00')
  dom = await snapshotDom()
  check('自定义2小时-提示合并计算', dom.quietReview.includes('不足 5 小时') && dom.quietReview.includes('合并'), dom.quietReview)
  await save('FE-03 证据：自定义 16:00–18:00')
  dom = await snapshotDom()
  api = await apiQuota(DAY_AT)
  check('自定义2小时-即时生效', api.quiet.active === true && dom.quietState.includes('当前处于静默'), JSON.stringify({ quiet: api.quiet, state: dom.quietState }))
  check('自定义2小时-恢复时刻', (api.quiet.nextResumeAt ?? '').length > 0, JSON.stringify(api.quiet))
  recordShot({
    ...(await shotOf('390-custom-2h-saved')),
    viewport: 390,
    fontScale: 100,
    url: `${BASE}${PAGE}?at=${encodeURIComponent(DAY_AT)}`,
    purpose: '390 宽：自定义 16:00–18:00 加严，17:00 即时进入静默并给出恢复时刻',
    dom,
    api,
  })

  // 6) 关闭自定义：日间立即恢复触达
  await click('fe03-custom-toggle')
  dom = await snapshotDom()
  check('关闭自定义-文案不误导', dom.quietOff.includes('不是「关闭全部静默」') && !dom.quietReview.includes('不足 5 小时'), JSON.stringify({ off: dom.quietOff, review: dom.quietReview }))
  await save('FE-03 证据：关闭自定义')
  dom = await snapshotDom()
  api = await apiQuota(DAY_AT)
  check('关闭自定义-日间恢复', dom.quietState.includes('当前可正常触达') && api.quiet.active === false, JSON.stringify({ state: dom.quietState, quiet: api.quiet }))
  check('关闭自定义-写入零长度', api.quiet.start === api.quiet.end && api.quiet.enabled === false, JSON.stringify(api.quiet))
  recordShot({
    ...(await shotOf('390-custom-off-saved')),
    viewport: 390,
    fontScale: 100,
    url: `${BASE}${PAGE}?at=${encodeURIComponent(DAY_AT)}`,
    purpose: '390 宽：关闭自定义后 17:00 立即恢复触达，写入零长度窗口',
    dom,
    api,
  })

  // 7) 关闭自定义后到 23:45：夜间底线仍静默（不等于关闭全部静默）
  await goto(`${PAGE}?at=${encodeURIComponent(NIGHT_AT)}`, 390)
  dom = await snapshotDom()
  api = await apiQuota(NIGHT_AT)
  check('关闭自定义-夜间仍静默', api.quiet.enabled === false && api.quiet.active === true && dom.quietState.includes('当前处于静默'), JSON.stringify({ quiet: api.quiet, state: dom.quietState }))
  check('关闭自定义-夜间文案', dom.quietOff.includes('23:30–07:00') && dom.baseline.includes('23:30–07:00'), dom.quietOff)
  recordShot({
    ...(await shotOf('390-night-custom-off')),
    viewport: 390,
    fontScale: 100,
    url: `${BASE}${PAGE}?at=${encodeURIComponent(NIGHT_AT)}`,
    purpose: '390 宽：自定义已关闭但 23:45 夜间底线仍静默（安全底线不可关闭）',
    dom,
    api,
  })

  // 8) 一键回默认：夜间 23:45 立即按默认档与默认窗口判定
  await click('fe03-restore')
  await waitNotice('已恢复默认')
  dom = await snapshotDom()
  api = await apiQuota(NIGHT_AT)
  check(
    '一键回默认-即时生效',
    dom.summary.includes('强度 默认') && dom.summary.includes('每日最多 2 条') && api.policy.intensity === 'normal' && api.policy.dailyCap === 2,
    JSON.stringify({ summary: dom.summary, policy: api.policy }),
  )
  check('一键回默认-窗口恢复', api.quiet.start === '23:30' && api.quiet.end === '07:00' && api.quiet.active === true, JSON.stringify(api.quiet))
  recordShot({
    ...(await shotOf('390-restored-default')),
    viewport: 390,
    fontScale: 100,
    url: `${BASE}${PAGE}?at=${encodeURIComponent(NIGHT_AT)}`,
    purpose: '390 宽：一键回默认（强度默认 + 23:30–07:00），夜间仍静默且即时生效',
    dom,
    api,
  })

  // 9) 键盘焦点可见：Tab 后活动元素有轮廓（全局 :focus-visible token）
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
  await sleep(250)
  const focus = await evaluate(`(() => {
    const el = document.activeElement;
    if (!el) return { tag: null, outline: null, width: null };
    const style = getComputedStyle(el);
    return { tag: el.tagName, text: (el.textContent || '').trim().slice(0, 20), outline: style.outlineStyle, width: style.outlineWidth };
  })()`)
  check('焦点可见', focus.tag !== null && focus.outline !== 'none', JSON.stringify(focus))
} finally {
  // favicon 404 与本页功能无关，单独记录但不作为失败项
  const fatalErrors = consoleErrors.filter((e) => !`${e.url} ${e.text}`.includes('favicon'))
  manifest.checks = checks
  manifest.fatalErrors = fatalErrors
  manifest.passed = checks.every((c) => c.ok) && fatalErrors.length === 0
  writeFileSync(join(EVID_DIR, 'browser-checks.json'), `${JSON.stringify(manifest, null, 2)}\n`)
  ws.close()
  chrome.kill('SIGKILL')
}

if (!manifest.passed) {
  console.error(
    JSON.stringify(
      { passed: manifest.passed, failed: checks.filter((c) => !c.ok), consoleErrors: manifest.fatalErrors ?? consoleErrors },
      null,
      2,
    ),
  )
  process.exitCode = 1
} else {
  console.log(`FE-03 浏览器证据通过：${manifest.screenshots.length} 张截图，${checks.length} 项断言`)
}
