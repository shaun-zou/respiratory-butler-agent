/**
 * HTTP 级端到端门禁（第八阶段）。
 *
 * 运行：npm run e2e（Linux 下无需额外参数；脚本自己拉起 next dev）
 * 说明：浏览器自动化在本环境不可用，这里用真实 HTTP 请求覆盖页面背后的接口契约；
 *      页面渲染另由各页面的加载/空/错误态与组件测试覆盖，限制见 README 段落与汇报。
 *
 * 覆盖：对话流式主链路、转人工草稿确认提交、晨间摘要、复诊材料勾选导出、
 *      流失拒绝后不二次劝说、夜间极简两个出口（含高危）。
 */

import { spawn, type ChildProcess } from 'node:child_process'
import { rmSync } from 'node:fs'

const PORT = Number(process.env.E2E_PORT ?? 3124)
const BASE = `http://127.0.0.1:${PORT}`
const PGLITE_DIR = process.env.E2E_PGLITE_DIR ?? './.pglite-e2e'
const READY_TIMEOUT_MS = 180_000
const RUN_ID = Date.now().toString(36)

interface Check {
  name: string
  passed: boolean
  detail: string
  ms: number
}

const checks: Check[] = []

async function run(name: string, fn: () => Promise<string>): Promise<void> {
  const started = Date.now()
  try {
    const detail = await fn()
    checks.push({ name, passed: true, detail, ms: Date.now() - started })
  } catch (e) {
    checks.push({ name, passed: false, detail: e instanceof Error ? e.message : String(e), ms: Date.now() - started })
  }
}

function assert(cond: unknown, message: string): asserts cond {
  if (!cond) throw new Error(message)
}

async function getJson(path: string): Promise<{ status: number; body: any }> {
  const res = await fetch(`${BASE}${path}`)
  const body = await res.json()
  return { status: res.status, body }
}

async function waitReady(): Promise<void> {
  const deadline = Date.now() + READY_TIMEOUT_MS
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE}/api/reports/morning`)
      if (res.ok) return
    } catch {
      // 服务未就绪
    }
    await new Promise((r) => setTimeout(r, 1000))
  }
  throw new Error(`dev server 在 ${READY_TIMEOUT_MS}ms 内未就绪`)
}

async function main(): Promise<void> {
  rmSync(PGLITE_DIR, { recursive: true, force: true })

  let server: ChildProcess | null = null
  const startedAll = Date.now()
  try {
    server = spawn('./node_modules/.bin/next', ['dev', '-p', String(PORT)], {
      env: {
        ...process.env,
        PGLITE_DIR,
        NEXT_TELEMETRY_DISABLED: '1',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let serverLog = ''
    server.stdout?.on('data', (d: Buffer) => {
      serverLog += d.toString()
    })
    server.stderr?.on('data', (d: Buffer) => {
      serverLog += d.toString()
    })

    try {
      await waitReady()
    } catch (e) {
      throw new Error(`${e instanceof Error ? e.message : String(e)}\n${serverLog.slice(-800)}`)
    }

    await run('对话主链路与流式', async () => {
      const res = await fetch(`${BASE}/api/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          text: 'AHI 是什么',
          sessionId: `e2e-chat-${RUN_ID}`,
          requestId: `e2e-chat-${RUN_ID}`,
        }),
      })
      assert(res.status === 200, `状态码 ${res.status}`)
      assert((res.headers.get('content-type') ?? '').includes('ndjson'), '未返回流式内容')
      const lines = (await res.text()).split('\n').filter(Boolean).map((l) => JSON.parse(l))
      const types = lines.map((l) => l.type)
      assert(types[0] === 'ack', '首事件不是 ack')
      assert(types.includes('stage'), '缺少阶段进度')
      assert(types.includes('chunk'), '缺少分片')
      const final = lines.find((l) => l.type === 'final')
      assert(final, '缺少 final 事件')
      assert(typeof final.firstTokenMs === 'number' && final.firstTokenMs >= 0, '首字时延不是真实数值')
      assert(final.payload.persistence?.messages === true, '消息未落库')
      assert(final.payload.persistence?.tracking?.written > 0, '埋点未落库')
      return `事件 ${types.join('→')}；首字 ${final.firstTokenMs}ms；落库消息/埋点 ${final.payload.persistence.messages}/${final.payload.persistence.tracking.written}`
    })

    await run('转人工草稿确认后提交', async () => {
      const sessionId = `e2e-handoff-${RUN_ID}`
      const created = await fetch(`${BASE}/api/handoff`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId, topic: 'device_fault', trigger: 'user', priority: 'normal' }),
      })
      const draft = await created.json()
      assert(created.status === 200, `创建状态码 ${created.status}`)
      assert(draft.ticket?.status === 'pending_confirm', `草稿状态 ${draft.ticket?.status}`)
      assert(typeof draft.notice === 'string' && draft.notice.length > 0, '缺少用户可见提示')

      const confirmed = await fetch(`${BASE}/api/handoff/${encodeURIComponent(draft.ticket.id)}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'confirm' }),
      })
      const after = await confirmed.json()
      assert(confirmed.status === 200, `确认状态码 ${confirmed.status}`)
      assert(['submitted', 'queued'].includes(after.ticket?.status), `确认后状态 ${after.ticket?.status}`)

      const list = await getJson(`/api/handoff?sessionId=${encodeURIComponent(sessionId)}`)
      assert(list.body.tickets?.length === 1, `列表条数 ${list.body.tickets?.length}`)
      return `草稿 ${draft.ticket.id} → 确认后 ${after.ticket.status}`
    })

    await run('晨间摘要', async () => {
      const { status, body } = await getJson('/api/reports/morning')
      assert(status === 200, `状态码 ${status}`)
      if (body.empty) return '昨夜无数据，返回空态（符合降级口径）'
      assert(typeof body.nightDate === 'string', '缺少 nightDate')
      assert(Array.isArray(body.metrics) && body.metrics.length === 3, '核心指标不是 3 项')
      assert(body.trace && typeof body.trace.sampleNights === 'number', '缺少溯源样本晚数')
      assert(typeof body.ruleVersion === 'string', '缺少规则版本')
      return `${body.nightDate} · ${body.branch} · 样本 ${body.trace.sampleNights} 晚`
    })

    await run('复诊材料勾选导出', async () => {
      const userId = `e2e-visit-${RUN_ID}`
      const json = await getJson(
        `/api/reports/visit-pack?userId=${encodeURIComponent(userId)}&fields=${encodeURIComponent('平均使用时长,依从性')}&revisit=2026-04-10&confirm=1`,
      )
      assert(json.status === 200, `状态码 ${json.status}`)
      const pack = json.body.pack ?? json.body
      const selected = (pack.sections ?? []).flatMap((s: any) => s.rows).filter((r: any) => r.selected)
      assert(selected.length > 0, '没有可勾选字段')
      assert(
        selected.every((r: any) => r.label === '平均使用时长' || r.label === '依从性'),
        `出现了未勾选字段：${selected.map((r: any) => r.label).join('/')}`,
      )
      const sensitive = (pack.sensitiveFields ?? []).filter((f: string) => selected.some((r: any) => r.label === f))
      assert(sensitive.length === 0, `敏感字段被默认勾选：${sensitive.join('/')}`)

      const html = await fetch(
        `${BASE}/api/reports/visit-pack?userId=${encodeURIComponent(userId)}&fields=${encodeURIComponent('平均使用时长,依从性')}&revisit=2026-04-10&confirm=1&format=html`,
      )
      assert(html.status === 200, `HTML 状态码 ${html.status}`)
      const text = await html.text()
      assert(text.includes('非诊断结论'), 'HTML 缺少固定声明')
      return `勾选 ${selected.length} 项导出；HTML 含固定声明`
    })

    await run('流失预警不二次劝说', async () => {
      const sessionId = `e2e-lapse-${RUN_ID}`
      const post = async (seq: number) => {
        const res = await fetch(`${BASE}/api/chat`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ text: '不想戴了', sessionId, requestId: `${sessionId}-${seq}` }),
        })
        const lines = (await res.text()).split('\n').filter(Boolean).map((l) => JSON.parse(l))
        const final = lines.find((l) => l.type === 'final')
        assert(final, '缺少 final 事件')
        return final.payload
      }
      const first = await post(1)
      const second = await post(2)
      assert(first.lapse?.careSent === true, '首轮未发关切')
      assert(first.lapse?.suppressed === false, '首轮不应被抑制')
      assert(second.lapse?.careSent === false, '次轮仍重复发送关切')
      assert(second.lapse?.suppressed === true, '次轮未被抑制')
      assert(second.text !== first.text, '次轮文案与首轮相同，可能重复劝说')
      return `首轮 careSent=${first.lapse?.careSent}；次轮 careSent=${second.lapse?.careSent}（只收口）`
    })

    await run('夜间极简两个出口', async () => {
      const minimal = await fetch(`${BASE}/api/night/answer`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text: '漏气', sessionId: `e2e-night-${RUN_ID}`, at: '2026-03-10T18:30:00.000Z' }),
      })
      const view = (await minimal.json()).view
      assert(minimal.status === 200, `状态码 ${minimal.status}`)
      assert((view.exits ?? []).length === 2, `出口数量 ${view.exits?.length}`)
      // Q2：夜间正常回答固定「重新描述 / 转人工」，不只校验数量
      assert((view.exits ?? []).join('|') === '重新描述|转人工', `夜间出口文案 ${view.exits?.join('、')}`)
      // 正文句数只算结论 + 动作 + 尾句，SA-1/SA-3 属声明区不计入极简上限
      const bodyParts = [view.conclusion, ...(view.actions ?? []), view.tail].filter(
        (s: string | null | undefined) => typeof s === 'string' && s.trim().length > 0,
      )
      assert(bodyParts.length <= 3, `正文 ${bodyParts.length} 句，超过极简上限`)
      assert((view.disclaimers ?? []).includes('SA-3'), '缺少 SA-3 声明')

      const urgent = await fetch(`${BASE}/api/night/answer`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text: '胸口痛', sessionId: `e2e-night-${RUN_ID}`, at: '2026-03-10T18:30:00.000Z' }),
      })
      const urgentView = (await urgent.json()).view
      assert((urgentView.exits ?? []).some((e: string) => /120|急救|急诊/.test(e)), '高危缺少急救出口')
      assert((urgentView.exits ?? []).length === 2, '高危出口不是两个')
      return `极简正文 ${bodyParts.length} 句 / ${view.exits.length} 个出口；高危出口 ${urgentView.exits.join('、')}`
    })
  } finally {
    if (server) {
      server.kill('SIGTERM')
      await new Promise((r) => setTimeout(r, 800))
      if (!server.killed) server.kill('SIGKILL')
    }
  }

  const total = Date.now() - startedAll
  console.log('\n── E2E（HTTP 级）──')
  for (const c of checks) {
    console.log(`${c.passed ? '✅' : '❌'} ${c.name}（${c.ms}ms）：${c.detail}`)
  }
  const passed = checks.filter((c) => c.passed).length
  console.log(`\nE2E：${passed}/${checks.length} 通过；总耗时 ${(total / 1000).toFixed(1)}s（端口 ${PORT}）`)
  if (passed !== checks.length) process.exitCode = 1
}

void main()
