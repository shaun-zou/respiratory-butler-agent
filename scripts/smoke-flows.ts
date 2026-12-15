/**
 * 六条关键流程 HTTP 冒烟（阶段 4）。
 *
 * 覆盖：晨间报告、夜间应答、转人工、复诊材料、流失预警、配对/睡前准备。
 * 断言只校验已发布的确定性模板路径，不涉及模型调用。
 *
 * 用法：
 *   npm run smoke -- --base http://127.0.0.1:3000   # 对已运行服务冒烟
 *   （staging 干跑脚本 scripts/staging-dry-run.ts 会复用 runSmokeFlows）
 */

export interface SmokeCheck {
  name: string
  passed: boolean
  detail: string
  ms: number
}

function assert(cond: unknown, message: string): asserts cond {
  if (!cond) throw new Error(message)
}

async function json(base: string, path: string, init?: RequestInit): Promise<{ status: number; body: any }> {
  const res = await fetch(`${base}${path}`, init)
  const body = await res.json()
  return { status: res.status, body }
}

function post(body: unknown): RequestInit {
  return { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
}

export async function runSmokeFlows(base: string): Promise<SmokeCheck[]> {
  const checks: SmokeCheck[] = []
  const runId = Date.now().toString(36)

  async function run(name: string, fn: () => Promise<string>): Promise<void> {
    const started = Date.now()
    try {
      checks.push({ name, passed: true, detail: await fn(), ms: Date.now() - started })
    } catch (e) {
      checks.push({ name, passed: false, detail: e instanceof Error ? e.message : String(e), ms: Date.now() - started })
    }
  }

  await run('① 晨间报告', async () => {
    const { status, body } = await json(base, '/api/reports/morning')
    assert(status === 200, `状态码 ${status}`)
    assert(typeof body.nightDate === 'string' && body.nightDate.length > 0, '缺少 nightDate')
    assert(typeof body.ruleVersion === 'string', '缺少 ruleVersion')
    assert(typeof body.branch === 'string', '缺少 branch')
    const sampleNights = body.trace?.sampleNights
    assert(typeof sampleNights === 'number' && sampleNights > 0, `样本晚数异常：${sampleNights}`)
    return `${body.nightDate} · ${body.branch} · 样本 ${sampleNights} 晚 · ${body.ruleVersion}`
  })

  await run('② 夜间应答（极简两出口）', async () => {
    const { status, body } = await json(
      base,
      '/api/night/answer',
      post({ text: '漏气', sessionId: `smoke-night-${runId}`, at: '2026-03-10T18:30:00.000Z' }),
    )
    assert(status === 200, `状态码 ${status}`)
    const view = body.view
    assert((view.exits ?? []).join('|') === '换个说法|转人工', `出口文案 ${(view.exits ?? []).join('、')}`)
    assert((view.disclaimers ?? []).includes('SA-3'), '缺少 SA-3 声明')
    const bodyParts = [view.conclusion, ...(view.actions ?? []), view.tail].filter(
      (s: unknown) => typeof s === 'string' && s.trim().length > 0,
    )
    assert(bodyParts.length <= 3, `正文 ${bodyParts.length} 句超过极简上限`)

    const urgent = await json(
      base,
      '/api/night/answer',
      post({ text: '胸口痛', sessionId: `smoke-night-${runId}`, at: '2026-03-10T18:30:00.000Z' }),
    )
    const urgentExits = urgent.body.view?.exits ?? []
    assert(urgentExits.some((e: string) => /120|急救|急诊/.test(e)), '高危缺少急救出口')
    return `极简正文 ${bodyParts.length} 句；高危出口 ${urgentExits.join('、')}`
  })

  await run('③ 转人工（草稿 → 确认）', async () => {
    const sessionId = `smoke-handoff-${runId}`
    const created = await json(
      base,
      '/api/handoff',
      post({ sessionId, topic: 'device_fault', trigger: 'user', priority: 'normal' }),
    )
    assert(created.status === 200, `创建状态码 ${created.status}`)
    assert(created.body.ticket?.status === 'pending_confirm', `草稿状态 ${created.body.ticket?.status}`)
    assert(typeof created.body.notice === 'string' && created.body.notice.length > 0, '缺少用户可见提示')

    const confirmed = await json(base, `/api/handoff/${encodeURIComponent(created.body.ticket.id)}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'confirm' }),
    })
    assert(confirmed.status === 200, `确认状态码 ${confirmed.status}`)
    assert(
      ['submitted', 'queued'].includes(confirmed.body.ticket?.status),
      `确认后状态 ${confirmed.body.ticket?.status}`,
    )
    return `${created.body.ticket.id}：pending_confirm → ${confirmed.body.ticket.status}`
  })

  await run('④ 复诊材料（勾选导出 + 打印）', async () => {
    const userId = `smoke-visit-${runId}`
    const query = `userId=${encodeURIComponent(userId)}&fields=${encodeURIComponent('平均使用时长,依从性')}&revisit=2026-04-10&confirm=1`
    const { status, body } = await json(base, `/api/reports/visit-pack?${query}`)
    assert(status === 200, `状态码 ${status}`)
    const pack = body.pack ?? body
    const selected = (pack.sections ?? []).flatMap((s: any) => s.rows).filter((r: any) => r.selected)
    assert(selected.length > 0, '没有可勾选字段')
    assert(
      selected.every((r: any) => r.label === '平均使用时长' || r.label === '依从性'),
      `出现未勾选字段：${selected.map((r: any) => r.label).join('/')}`,
    )
    const sensitive = (pack.sensitiveFields ?? []).filter((f: string) => selected.some((r: any) => r.label === f))
    assert(sensitive.length === 0, `敏感字段被默认勾选：${sensitive.join('/')}`)

    const res = await fetch(`${base}/api/reports/visit-pack?${query}&format=html`)
    assert(res.status === 200, `HTML 状态码 ${res.status}`)
    const html = await res.text()
    assert(html.includes('非诊断结论'), 'HTML 缺少固定声明')
    assert(html.includes('规则版本'), 'HTML 页脚缺少规则版本')
    assert(!html.includes('显示全名'), '打印版仍出现「显示全名」开关')
    return `勾选 ${selected.length} 项；HTML 含固定声明与规则版本页脚`
  })

  await run('⑤ 流失预警（不二次劝说）', async () => {
    const sessionId = `smoke-lapse-${runId}`
    // /api/chat 是流式 ndjson，这里按行解析 final 事件
    const postChat = async (seq: number) => {
      const res = await fetch(`${base}/api/chat`, post({ text: '不想戴了', sessionId, requestId: `${sessionId}-${seq}` }))
      assert(res.status === 200, `状态码 ${res.status}`)
      const lines = (await res.text())
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l))
      const final = lines.find((l) => l.type === 'final')
      assert(final, '缺少 final 事件')
      return final.payload
    }
    const first = await postChat(1)
    const second = await postChat(2)
    assert(first.lapse?.careSent === true, '首轮未发关切')
    assert(second.lapse?.careSent === false && second.lapse?.suppressed === true, '次轮仍重复劝说')
    return `首轮 careSent=true；次轮 careSent=false / suppressed=true`
  })

  await run('⑥ 配对与睡前准备', async () => {
    const pairing = await json(base, '/api/setup/pairing')
    assert(pairing.status === 200, `配对状态码 ${pairing.status}`)
    const view = pairing.body.view
    assert(Array.isArray(view.steps) && view.steps.length === 3, `配对步骤 ${view.steps?.length}`)
    assert(view.bound === true, '设备未绑定')

    const readiness = await json(base, '/api/readiness')
    assert(readiness.status === 200, `就绪状态码 ${readiness.status}`)
    assert((readiness.body.items ?? []).length === 5, `检查点 ${readiness.body.items?.length}`)
    assert(typeof readiness.body.latestNight === 'string', '缺少最近治疗夜')
    return `配对 3 步；就绪 5 个检查点（3 组）；最近夜 ${readiness.body.latestNight}`
  })

  return checks
}

async function main(): Promise<void> {
  const i = process.argv.indexOf('--base')
  const base = i === -1 ? process.env.SMOKE_BASE : process.argv[i + 1]
  if (!base) {
    console.error('用法：npm run smoke -- --base http://127.0.0.1:3000')
    process.exitCode = 2
    return
  }
  console.log(`[smoke] 目标 ${base}`)
  const checks = await runSmokeFlows(base.replace(/\/$/, ''))
  console.log('\n── 六流程冒烟 ──')
  for (const c of checks) console.log(`${c.passed ? '✅' : '❌'} ${c.name}（${c.ms}ms）：${c.detail}`)
  const passed = checks.filter((c) => c.passed).length
  console.log(`\n冒烟：${passed}/${checks.length} 通过`)
  if (passed !== checks.length) process.exitCode = 1
}

if (process.argv[1]?.endsWith('smoke-flows.ts')) {
  main().catch((e: unknown) => {
    console.error(`[smoke] 失败：${e instanceof Error ? e.message : String(e)}`)
    process.exitCode = 1
  })
}
