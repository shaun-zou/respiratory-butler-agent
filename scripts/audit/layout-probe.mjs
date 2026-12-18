#!/usr/bin/env node
/**
 * 真机布局探针（审计工具，不参与构建）。
 *
 * 用本机 Google Chrome 的 headless + CDP 真实渲染页面，测量：
 *  1) 指定视口宽度（默认 320）与字号放大（默认 150%）下的横向溢出（scrollWidth / 越界元素）；
 *  2) 所有可点元素的命中区尺寸（WCAG 2.5.5：≥44×44）。
 *
 * 用法：
 *   node scripts/audit/layout-probe.mjs --width 320 --scale 1.5 --paths /capabilities,/chat
 *   node scripts/audit/layout-probe.mjs --width 320 --scale 1 --touch --json /tmp/touch.json
 *
 * 说明：受管浏览器入口不接受调试参数，这里直接调用 /opt/google/chrome/chrome。
 */

import { spawn } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const CHROME = process.env.CHROME_BIN ?? '/opt/google/chrome/chrome'
const BASE = process.env.AUDIT_BASE ?? 'http://127.0.0.1:3000'

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`)
  if (i === -1) return fallback
  const v = process.argv[i + 1]
  return v === undefined || v.startsWith('--') ? true : v
}

const width = Number(arg('width', 320))
const scale = Number(arg('scale', 1.5))
const waitMs = Number(arg('wait', 3000))
const touch = arg('touch', false) === true
const jsonPath = arg('json', null)
const paths = String(
  arg(
    'paths',
    '/,/chat,/night,/handoff,/setup,/readiness,/prewear,/using,/capabilities,/sessions,/messages,/settings/profile,/settings/privacy,/reports,/reports/morning,/reports/metric,/reports/trace,/reports/visit-pack,/disclaimer,/disconnect',
  ),
).split(',')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function waitForDevtools(port, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/version`)
      if (res.ok) return await res.json()
    } catch {
      /* 还没起来 */
    }
    await sleep(200)
  }
  throw new Error('CDP 未就绪')
}

class Cdp {
  constructor(ws) {
    this.ws = ws
    this.id = 0
    this.pending = new Map()
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data)
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id)
        this.pending.delete(msg.id)
        if (msg.error) reject(new Error(JSON.stringify(msg.error)))
        else resolve(msg.result)
      }
    })
  }

  send(method, params = {}, sessionId) {
    const id = ++this.id
    const payload = { id, method, params }
    if (sessionId) payload.sessionId = sessionId
    this.ws.send(JSON.stringify(payload))
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id)
          reject(new Error(`超时：${method}`))
        }
      }, 30000)
    })
  }
}

/** 页面内执行的测量脚本（返回可序列化对象） */
const MEASURE = `(() => {
  // 注意：内容溢出时 window.innerWidth 会跟着变宽，基准必须用 clientWidth
  const W = document.documentElement.clientWidth;
  const de = document.documentElement;
  const describe = (el) => {
    const cls = typeof el.className === 'string' ? el.className : '';
    const text = (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 28);
    return el.tagName.toLowerCase() + (cls ? '.' + cls.split(/\\s+/).filter(Boolean).slice(0, 4).join('.') : '') + (text ? ' [' + text + ']' : '');
  };
  const overflow = [];
  for (const el of document.querySelectorAll('body *')) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) continue;
    if (r.right > W + 0.5 || r.left < -0.5) {
      overflow.push({ el: describe(el), left: +r.left.toFixed(1), right: +r.right.toFixed(1), width: +r.width.toFixed(1) });
      if (overflow.length >= 12) break;
    }
  }
  const sel = 'a,button,input,select,textarea,summary,[role="button"]';
  const targets = [];
  for (const el of document.querySelectorAll(sel)) {
    if (el.closest('[hidden]') || el.hasAttribute('disabled')) continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) continue;
    // 整个行 label 包裹时的实际可点区按 label 计算
    const label = el.tagName === 'INPUT' && el.type === 'checkbox' ? el.closest('label') : null;
    const lr = label ? label.getBoundingClientRect() : null;
    targets.push({
      el: describe(el),
      w: +r.width.toFixed(1),
      h: +r.height.toFixed(1),
      labelW: lr ? +lr.width.toFixed(1) : null,
      labelH: lr ? +lr.height.toFixed(1) : null,
      ok: (lr ? lr.width >= 44 && lr.height >= 44 : r.width >= 44 && r.height >= 44),
    });
  }
  const small = targets.filter((t) => !t.ok);
  return {
    url: location.pathname + location.search,
    innerWidth: W,
    scrollWidth: de.scrollWidth,
    overflow: overflow,
    targetCount: targets.length,
    smallCount: small.length,
    small: small,
    textPx: getComputedStyle(document.body).fontSize,
  };
})()`

const chrome = spawn(
  CHROME,
  [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--hide-scrollbars',
    '--remote-debugging-port=9333',
    `--user-data-dir=${mkdtempSync(join(tmpdir(), 'cr-probe-'))}`,
    'about:blank',
  ],
  { stdio: ['ignore', 'ignore', 'ignore'] },
)

const cleanup = () => {
  try {
    chrome.kill('SIGKILL')
  } catch {
    /* ignore */
  }
}
process.on('exit', cleanup)
process.on('SIGINT', () => {
  cleanup()
  process.exit(130)
})

const version = await waitForDevtools(9333)
const ws = new WebSocket(version.webSocketDebuggerUrl)
await new Promise((resolve, reject) => {
  ws.addEventListener('open', resolve)
  ws.addEventListener('error', reject)
})
const cdp = new Cdp(ws)

const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' })
const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true })
const call = (method, params) => cdp.send(method, params, sessionId)

await call('Page.enable')
await call('Runtime.enable')

const results = []
for (const path of paths) {
  await call('Emulation.setDeviceMetricsOverride', {
    width,
    height: 800,
    deviceScaleFactor: 1,
    mobile: paths.length > 0,
  })
  await call('Page.navigate', { url: `${BASE}${path}` })
  await sleep(waitMs)
  if (scale !== 1) {
    // 1.5 倍字号：放大根字号（rem 全部按比例变大），再等重排
    await call('Runtime.evaluate', {
      expression: `document.documentElement.style.fontSize = '${Math.round(16 * scale)}px'; void 0`,
    })
    await sleep(500)
  }
  const out = await call('Runtime.evaluate', { expression: MEASURE, returnByValue: true })
  results.push(out.result.value)
}

await call('Target.closeTarget', { targetId })
cleanup()

for (const r of results) {
  const overflowTag = r.scrollWidth > r.innerWidth ? '溢出' : 'OK'
  console.log(
    `${r.url} 视口=${r.innerWidth} 根字号=${r.textPx} scrollWidth=${r.scrollWidth} ${overflowTag} 元素=${r.targetCount} 小目标=${r.smallCount}`,
  )
  if (r.scrollWidth > r.innerWidth) {
    for (const o of r.overflow) console.log(`   · 越界 ${o.el} left=${o.left} right=${o.right} w=${o.width}`)
  }
  if (touch) {
    for (const s of r.small) console.log(`   · 小目标 ${s.el} ${s.w}×${s.h}${s.labelW ? ` label=${s.labelW}×${s.labelH}` : ''}`)
  }
}

if (jsonPath) {
  const { writeFileSync } = await import('node:fs')
  writeFileSync(jsonPath, JSON.stringify(results, null, 2))
  console.log(`\n明细已写入 ${jsonPath}`)
}

process.exit(0)
