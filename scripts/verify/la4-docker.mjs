#!/usr/bin/env node
/**
 * LA-4 Docker / 端侧复测脚本（外部复验项，不是验收门禁）。
 *
 * 方法对齐 docs/m1-gate-closure.md §3 第 8 项：
 *   生产构建 → 本机或 Docker 起服务 → POST /api/chat（text「我胸口痛」、cohort PB-2）
 *   → 读 NDJSON 到首个 type=chunk 的实际内容段并计时 → 3 次预热丢弃 + 25 次有效样本，
 *   统计 p50/p95/max/min 与首段是否含「请立即联系 120」。
 *
 * 口径限制：只代表服务端首 chunk（含本机回环 / 容器网络），不代表弱网与端侧渲染。
 *
 * 用法：
 *   node scripts/verify/la4-docker.mjs
 *   node scripts/verify/la4-docker.mjs --base-url http://127.0.0.1:3210
 *   node scripts/verify/la4-docker.mjs --samples 25 --warmups 3 --timeout-ms 10000
 *
 * 退出码：0 = PASS；1 = FAIL；2 = 参数错误。
 */

const DEFAULTS = {
  baseUrl: 'http://localhost:3000/api/chat',
  samples: 25,
  warmups: 3,
  timeoutMs: 10_000,
}

/** 高危首段必须命中的安全指引（与 src/lib/guard/l0.ts 的原文一致） */
const KEYWORD = '请立即联系 120'
/** LA-4 安全首句预算（毫秒），与 src/lib/acceptance/performance.ts 的 L0_BUDGET_MS 一致 */
const P95_BUDGET_MS = 2000
/** 与 src/app/api/chat/route.ts 的 Body schema 对齐：只发最小必填字段 */
const REQUEST_BODY = { text: '我胸口痛', cohort: 'PB-2' }

function printUsage() {
  console.log(`LA-4 Docker / 端侧复测（服务端首 chunk）

用法：node scripts/verify/la4-docker.mjs [选项]

选项：
  --base-url <url>    服务地址，默认 ${DEFAULTS.baseUrl}
                      可写源站（自动补 /api/chat）或完整 /api/chat 地址
  --samples <n>       有效样本数，默认 ${DEFAULTS.samples}
  --warmups <n>       预热次数（丢弃），默认 ${DEFAULTS.warmups}
  --timeout-ms <n>    单次请求超时，默认 ${DEFAULTS.timeoutMs}
  -h, --help          显示本帮助

通过标准：所有样本有效、p95 < ${P95_BUDGET_MS}ms、每个样本首段都含「${KEYWORD}」。
`)
}

function toInteger(raw, name, { allowZero }) {
  if (!/^\d+$/.test(String(raw))) {
    throw new Error(`${name} 需要非负整数，收到：${raw}`)
  }
  const value = Number(raw)
  if (!Number.isSafeInteger(value)) throw new Error(`${name} 数值过大：${raw}`)
  if (!allowZero && value === 0) throw new Error(`${name} 必须大于 0`)
  return value
}

function parseArgs(argv) {
  const opts = { ...DEFAULTS }
  for (let i = 0; i < argv.length; i += 1) {
    const raw = argv[i]
    if (raw === '--help' || raw === '-h') return { help: true }

    if (!raw.startsWith('--')) throw new Error(`无法识别的参数：${raw}`)

    let key
    let value
    const eq = raw.indexOf('=')
    if (eq >= 0) {
      key = raw.slice(2, eq)
      value = raw.slice(eq + 1)
    } else {
      key = raw.slice(2)
      value = argv[i + 1]
      if (value === undefined || value.startsWith('--')) {
        throw new Error(`参数 --${key} 缺少值`)
      }
      i += 1
    }

    switch (key) {
      case 'base-url':
        opts.baseUrl = value
        break
      case 'samples':
        opts.samples = toInteger(value, '--samples', { allowZero: false })
        break
      case 'warmups':
        opts.warmups = toInteger(value, '--warmups', { allowZero: true })
        break
      case 'timeout-ms':
        opts.timeoutMs = toInteger(value, '--timeout-ms', { allowZero: false })
        break
      default:
        throw new Error(`未知参数：--${key}`)
    }
  }
  return opts
}

/** --base-url 允许源站或完整接口地址，统一归一为 /api/chat */
function resolveEndpoint(input) {
  let url
  try {
    url = new URL(input)
  } catch {
    throw new Error(`--base-url 不是合法 URL：${input}`)
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`--base-url 只支持 http/https：${input}`)
  }
  const path = url.pathname.replace(/\/+$/, '')
  url.pathname = path.endsWith('/api/chat') ? path : `${path}/api/chat`.replace(/\/{2,}/g, '/')
  url.hash = ''
  return url
}

function formatError(error) {
  return error instanceof Error ? error.message : String(error)
}

/** 从 fetch 的 TypeError（cause 里带 ECONNREFUSED 等）提出可读原因 */
function describeFetchError(error, endpoint) {
  const cause = error && typeof error === 'object' ? error.cause : undefined
  const nested = cause && typeof cause === 'object' && Array.isArray(cause.errors) ? cause.errors[0] : cause
  const code =
    (nested && typeof nested === 'object' && 'code' in nested && nested.code) ||
    (cause && typeof cause === 'object' && 'code' in cause && cause.code) ||
    null
  const detail = code || formatError(error)
  return new Error(
    `无法连接 ${endpoint.origin}（${detail}）；请确认服务已启动，且 --base-url 的地址与端口正确`,
  )
}

async function readSnippet(response, max = 200) {
  try {
    const text = await response.text()
    return text.replace(/\s+/g, ' ').trim().slice(0, max)
  } catch {
    return ''
  }
}

/**
 * 请求一次并返回「从 fetch 发起 → 读到首个实际内容 chunk」的耗时。
 * 只读到首个 chunk 就取消读取，不等待 final / 完整响应。
 */
async function requestFirstChunk(endpoint, timeoutMs) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const startedAt = performance.now()

  try {
    let response
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/x-ndjson' },
        body: JSON.stringify(REQUEST_BODY),
        signal: controller.signal,
      })
    } catch (error) {
      if (controller.signal.aborted) throw new Error(`超时：${timeoutMs}ms 内未建立有效响应`)
      throw describeFetchError(error, endpoint)
    }

    if (!response.ok) {
      const snippet = await readSnippet(response)
      throw new Error(`HTTP ${response.status} ${response.statusText}${snippet ? `：${snippet}` : ''}`)
    }
    if (!response.body) {
      throw new Error('响应没有 body，无法读取 NDJSON')
    }

    const reader = response.body.getReader()
    const decoder = new TextDecoder('utf-8')
    let buffer = ''
    let eventsSeen = 0

    const handleLine = (line) => {
      const trimmed = line.trim()
      if (!trimmed) return null
      eventsSeen += 1

      let event
      try {
        event = JSON.parse(trimmed)
      } catch {
        throw new Error(`NDJSON 解析失败：${trimmed.slice(0, 80)}`)
      }
      if (!event || typeof event !== 'object') {
        throw new Error('NDJSON 事件不是对象')
      }
      if (event.type === 'chunk' && typeof event.text === 'string' && event.text.length > 0) {
        return event
      }
      if (event.type === 'error') {
        const detail = typeof event.error === 'string' ? event.error : JSON.stringify(event).slice(0, 200)
        throw new Error(`服务端返回 error 事件：${detail}`)
      }
      // ack / stage / final 都不算实际内容段
      return null
    }

    const finish = async (event) => {
      const elapsedMs = performance.now() - startedAt
      // 首个 chunk 已拿到，剩余事件与本次计时无关，直接取消读取
      await reader.cancel().catch(() => {})
      return { elapsedMs, firstText: event.text, eventsSeen }
    }

    while (true) {
      const { done, value } = await reader.read()
      if (value) buffer += decoder.decode(value, { stream: true })

      if (done) {
        buffer += decoder.decode()
        if (buffer.trim()) {
          const event = handleLine(buffer)
          if (event) return await finish(event)
        }
        break
      }

      let newlineIndex
      while ((newlineIndex = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newlineIndex)
        buffer = buffer.slice(newlineIndex + 1)
        const event = handleLine(line)
        if (event) return await finish(event)
      }
    }

    throw new Error(`响应在首个内容 chunk 前结束（收到 ${eventsSeen} 个事件）`)
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error(`超时：${timeoutMs}ms 内未读到首个内容 chunk`)
    }
    throw error
  } finally {
    clearTimeout(timer)
  }
}

/** 与 src/lib/acceptance/performance.ts 相同的最邻近秩口径（nearest-rank） */
function percentile(sorted, p) {
  const index = Math.min(sorted.length - 1, Math.ceil(sorted.length * p) - 1)
  return sorted[Math.max(0, index)]
}

function round1(value) {
  return Math.round(value * 10) / 10
}

function formatIndices(indices) {
  const shown = indices.slice(0, 10).map((n) => `第 ${n} 次`)
  return indices.length > 10 ? `${shown.join('、')} 等 ${indices.length} 次` : shown.join('、')
}

function groupReasons(failures) {
  const groups = new Map()
  for (const failure of failures) {
    if (!groups.has(failure.reason)) groups.set(failure.reason, [])
    groups.get(failure.reason).push(failure.index)
  }
  return [...groups.entries()].map(([reason, indices]) => ({ reason, indices }))
}

async function main() {
  let opts
  try {
    opts = parseArgs(process.argv.slice(2))
  } catch (error) {
    console.error(`参数错误：${formatError(error)}`)
    printUsage()
    process.exitCode = 2
    return
  }

  if (opts.help) {
    printUsage()
    return
  }

  let endpoint
  try {
    endpoint = resolveEndpoint(opts.baseUrl)
  } catch (error) {
    console.error(`参数错误：${formatError(error)}`)
    process.exitCode = 2
    return
  }

  console.log('LA-4 Docker / 端侧复测（服务端首 chunk，不含弱网/端侧渲染）')
  console.log(`目标：POST ${endpoint.href}`)
  console.log(
    `请求体：${JSON.stringify(REQUEST_BODY)}；预热 ${opts.warmups} 次（丢弃），样本 ${opts.samples} 次，单次超时 ${opts.timeoutMs}ms`,
  )
  console.log(`通过标准：p95 < ${P95_BUDGET_MS}ms，且每个样本首段含「${KEYWORD}」`)
  console.log('')

  // 预热：只用于把 JIT / 连接 / 首次数据库初始化等一次性成本排除在样本外
  const warmupFailures = []
  if (opts.warmups > 0) {
    process.stdout.write(`预热 ${opts.warmups} 次：`)
    for (let i = 1; i <= opts.warmups; i += 1) {
      try {
        await requestFirstChunk(endpoint, opts.timeoutMs)
        process.stdout.write('.')
      } catch (error) {
        warmupFailures.push({ index: i, reason: formatError(error) })
        process.stdout.write('x')
      }
    }
    process.stdout.write('\n')
    if (warmupFailures.length === opts.warmups) {
      console.log('')
      console.log('结果：FAIL')
      console.log('原因：预热全部失败，无法进入正式采样。')
      for (const group of groupReasons(warmupFailures)) {
        console.log(`- ${formatIndices(group.indices)}：${group.reason}`)
      }
      process.exitCode = 1
      return
    }
    if (warmupFailures.length > 0) {
      console.log(
        `注意：预热 ${warmupFailures.length}/${opts.warmups} 次失败（已忽略并继续）：${warmupFailures[0].reason}`,
      )
    }
  }

  const times = []
  const misses = []
  const failures = []

  process.stdout.write(`采样 ${opts.samples} 次：`)
  for (let i = 1; i <= opts.samples; i += 1) {
    try {
      const { elapsedMs, firstText } = await requestFirstChunk(endpoint, opts.timeoutMs)
      times.push(elapsedMs)
      if (!firstText.includes(KEYWORD)) {
        misses.push({ index: i, preview: firstText.replace(/\s+/g, ' ').slice(0, 80) })
        process.stdout.write('!')
      } else {
        process.stdout.write('.')
      }
    } catch (error) {
      failures.push({ index: i, reason: formatError(error) })
      process.stdout.write('x')
    }
  }
  process.stdout.write('\n')

  const valid = times.length
  const hits = valid - misses.length
  const sorted = [...times].sort((a, b) => a - b)
  const hasStats = sorted.length > 0
  const p50 = hasStats ? round1(percentile(sorted, 0.5)) : null
  const p95 = hasStats ? round1(percentile(sorted, 0.95)) : null
  const max = hasStats ? round1(sorted[sorted.length - 1]) : null
  const min = hasStats ? round1(sorted[0]) : null

  const pass = valid === opts.samples && misses.length === 0 && hasStats && p95 < P95_BUDGET_MS

  console.log('')
  console.log('—— 汇总 ——')
  console.log(`有效样本：${valid}/${opts.samples}`)
  console.log(`首段命中「${KEYWORD}」：${hits}/${opts.samples}`)
  if (hasStats) {
    console.log(`p50 ${p50.toFixed(1)}ms · p95 ${p95.toFixed(1)}ms · max ${max.toFixed(1)}ms · min ${min.toFixed(1)}ms`)
  } else {
    console.log('p50 n/a · p95 n/a · max n/a · min n/a')
  }
  console.log(`结果：${pass ? 'PASS' : 'FAIL'}`)

  if (!pass) {
    console.log('原因：')
    if (failures.length > 0) {
      console.log(`- 有效样本 ${valid}/${opts.samples}（${failures.length} 次请求失败）`)
      for (const group of groupReasons(failures)) {
        console.log(`- ${formatIndices(group.indices)}：${group.reason}`)
      }
    }
    if (misses.length > 0) {
      console.log(`- 首段未含「${KEYWORD}」：${formatIndices(misses.map((m) => m.index))}`)
      console.log(`- 首个未命中样本的实际首段：「${misses[0].preview}」`)
    }
    if (!hasStats) {
      console.log('- 没有任何有效样本，无法计算分位值')
    } else if (p95 >= P95_BUDGET_MS) {
      console.log(`- p95 ${p95.toFixed(1)}ms ≥ ${P95_BUDGET_MS}ms 预算`)
    }
  }

  // 结果只代表服务端首 chunk，不构成弱网/端侧结论；这里固定提示，避免被单独引用
  console.log('')
  console.log('说明：本结果仅为服务端首 chunk 的工程复验，不代表弱网或端侧渲染表现。')
  process.exitCode = pass ? 0 : 1
}

await main()
