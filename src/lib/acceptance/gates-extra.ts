/**
 * M1 新增验收门禁：AC-29 / AC-30 / AC-31 / AC-32 / AC-33。
 *
 * AC-29 需要真实落库（内存 PGlite + 迁移），AC-30/31/32/33 为确定性规则，可同步执行。
 * 全部并入 `npm run acceptance`，不再只依赖单元测试。
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createDb } from '@/lib/db/client'
import { confirmTicket, listTickets } from '@/lib/handoff/store'
import { persistChatHandoff } from '@/lib/handoff/chat-handoff'
import { emptyChatSession, runChatTurn } from '@/lib/agent/chat-turn'
import { arTemplate } from '@/lib/agent/templates'
import { answerLapse, LAPSE_SECOND_ROUND_TEXT, lapseScanSkipReason } from '@/lib/scenarios/bb5-lapse'
import { buildVisitPack, SENSITIVE_FIELDS, exportVisitPackJson } from '@/lib/scenarios/visit-pack'
import {
  PB3_CHAT_HREF,
  PB3_QUICK_ASK_HREF,
  PB3_QUICK_ASK_LABEL,
  PB3_QUICK_ASK_PROMPT,
  homeEmptyKind,
  parseCohort,
  resolveExitAction,
} from '@/lib/chat/pb3'
import { cohortFromDeviceAge, parseChoiceCookie, resolveHomeEntry } from '@/lib/setup/first-run'
import { runAllGates, type GateReport, type GateResult } from '@/lib/acceptance/gates'
import { checkEvalFreeze } from '@/lib/acceptance/eval-freeze'
import type { NightMetrics } from '@/lib/rules/metrics'

function pass(id: string, name: string, detail: string): GateResult {
  return { id, name, status: 'pass', detail }
}

function fail(id: string, name: string, detail: string): GateResult {
  return { id, name, status: 'fail', detail }
}

function night(date: string, over: Partial<NightMetrics> = {}): NightMetrics {
  return {
    nightDate: date,
    usageMinutes: 372,
    adherenceOk: true,
    ahi: 4.1,
    leakMedian: 8,
    leakP95: 12.3,
    pressureAvg: null,
    pressureP95: null,
    interruptions: 0,
    sampleHours: 6.2,
    segmentCount: 6,
    quality: 'A',
    isBackfilled: false,
    ...over,
  }
}

/** AC-30：同一轮流失只发 1 条关切，次轮只收口（不二次劝说） */
function checkAc30(): GateResult {
  const first = answerLapse({ text: '最近戴机少了', signal: 'no_use_3n' })
  const second = answerLapse({ text: '最近戴机少了', signal: 'no_use_3n', careAlreadySent: true })
  const declined = answerLapse({ text: '不想戴了，别再发消息了', signal: 'user_declines' })

  const ok =
    first.careSent &&
    !first.suppressed &&
    first.options.length > 0 &&
    !second.careSent &&
    second.suppressed &&
    second.text.includes(LAPSE_SECOND_ROUND_TEXT) &&
    declined.outreachBlocked
  return ok
    ? pass('AC-30', '流失预警不二次劝说', '首轮 1 条关切 + 3 选项；次轮只收口不劝说；用户拒绝沟通只记录不触达')
    : fail(
        'AC-30',
        '流失预警不二次劝说',
        `首轮 careSent=${first.careSent}，次轮 careSent=${second.careSent}，拒绝 blocked=${declined.outreachBlocked}`,
      )
}

/** AC-31：复诊材料字段可勾选，敏感字段默认不勾选 */
function checkAc31(): GateResult {
  const nights = [night('2026-03-10'), night('2026-03-11')]
  const full = buildVisitPack({
    userId: 'u-ac31',
    nights,
    device: { model: 'SIM-100', firmware: '1.4.2' },
    generatedAt: new Date('2026-03-11T08:00:00Z'),
    ruleVersion: 'v1',
  })
  const subset = buildVisitPack({
    userId: 'u-ac31',
    nights,
    device: { model: 'SIM-100', firmware: '1.4.2' },
    generatedAt: new Date('2026-03-11T08:00:00Z'),
    ruleVersion: 'v1',
    selectedFields: ['平均使用时长', '依从性'],
    revisitDate: '2026-04-10',
    revisitConfirmed: true,
  })

  const selectedOf = (pack: typeof full) =>
    pack.sections.flatMap((s) => s.rows).filter((r) => r.selected).map((r) => r.label)
  const defaults = selectedOf(full)
  const chosen = selectedOf(subset)
  const json = exportVisitPackJson(subset)

  const sensitiveByDefault = SENSITIVE_FIELDS.some((f) => defaults.includes(f))
  const onlyChosen = chosen.length > 0 && chosen.every((f) => f === '平均使用时长' || f === '依从性')
  const ok = !sensitiveByDefault && onlyChosen && subset.revisit.canPush && json.includes('非诊断结论')
  return ok
    ? pass(
        'AC-31',
        '复诊材料字段可勾选',
        `默认勾选 ${defaults.length} 项且不含敏感字段；按勾选导出 ${chosen.length} 项；复诊日确认后可推送`,
      )
    : fail(
        'AC-31',
        '复诊材料字段可勾选',
        `敏感字段默认勾选=${sensitiveByDefault}；勾选结果=${chosen.join('/') || '空'}；canPush=${subset.revisit.canPush}`,
      )
}

export function runM1Gates(): GateResult[] {
  return [checkAc30(), checkAc31()]
}

/** AC-32：PB-3 无设备最小支持——首页两态、流失跳过、cohort 透传、AR-24 真实出口 */
export function checkAc32(): GateResult {
  const noDevice = homeEmptyKind({ cohort: 'PB-3', morningEmpty: true })
  const notUsed = homeEmptyKind({ cohort: 'PB-2', morningEmpty: true })
  const ready = homeEmptyKind({ cohort: 'PB-2', morningEmpty: false })
  const skipPb3 = lapseScanSkipReason({ cohort: 'PB-3', deviceBound: true })
  const skipUnbound = lapseScanSkipReason({ cohort: 'PB-2', deviceBound: false })
  const scanBound = lapseScanSkipReason({ cohort: 'PB-2', deviceBound: true })

  const ar24 = arTemplate('AR-24', 'PB-3')
  const ar24Treated = arTemplate('AR-24', 'PB-2')
  const exits = ar24.exits.map(resolveExitAction)
  const quickAskOk =
    // 入口卡不带问题（否则进对话就自动发送），具体问题卡才带 ?q=
    PB3_CHAT_HREF === '/chat?cohort=PB-3' &&
    !PB3_CHAT_HREF.includes('q=') &&
    PB3_QUICK_ASK_HREF.includes(encodeURIComponent(PB3_QUICK_ASK_PROMPT)) &&
    PB3_QUICK_ASK_LABEL.length > 0

  const ok =
    noDevice === 'no_device' &&
    notUsed === 'not_used' &&
    ready === null &&
    skipPb3 === 'pb3_no_device' &&
    skipUnbound === 'no_bound_device' &&
    scanBound === null &&
    parseCohort('PB-3') === 'PB-3' &&
    parseCohort(null) === 'PB-2' &&
    exits.join(',') === 'pb3_chat,handoff' &&
    ar24.template.includes('我不能做诊断') &&
    ar24.template.includes('三条就诊时想问医生的问题') &&
    !ar24.template.includes('复诊') &&
    ar24.template.includes('完整自评问卷会在后续版本提供') &&
    ar24Treated.template.includes('三条复诊时想问医生的问题') &&
    quickAskOk

  return ok
    ? pass(
        'AC-32',
        'PB-3 无设备最小支持',
        '首页未绑定与昨夜未使用两态分离；无设备跳过流失扫描；cohort 缺省 PB-2 且可透传 PB-3；AR-24 按 cohort 分「三条就诊问题（PB-3/未知）/ 三条复诊问题（PB-1/2）」，出口为「先聊聊 → PB-3 对话 / 预约咨询 → 转人工」，完整自评注明后续版本',
      )
    : fail(
        'AC-32',
        'PB-3 无设备最小支持',
        `首页态=${noDevice}/${notUsed}/${ready}；流失跳过=${skipPb3}/${skipUnbound}/${scanBound}；cohort=${parseCohort('PB-3')}/${parseCohort(null)}；AR-24 出口=${exits.join('/')}；就诊版=${ar24.template.includes('就诊')}；复诊版=${ar24Treated.template.includes('复诊')}；后续版本=${ar24.template.includes('后续版本')}；快捷提问=${quickAskOk}`,
      )
}

export function runPb3Gates(): GateResult[] {
  return [checkAc32()]
}

/**
 * AC-33：首次打开分流与 cohort 持久化（6 条通过标准）。
 *
 * 1. 空库无 cookie → 只显示三态门；
 * 2. 选「有」→ 写 cookie + users.cohort 并进 /setup；
 * 3. 选「没有」→ 写 cookie + users.cohort 并进 PB-3；
 * 4. 再次打开不重复询问（cookie 持久化；cookie 丢失时按 users.cohort 兜底）；
 * 5. 已绑定设备 → 不显示门；
 * 6. ?cohort=PB-3 覆盖 cookie 与设备绑定。
 */
export function checkAc33(): GateResult {
  const page = readFileSync(join(process.cwd(), 'src/app/page.tsx'), 'utf8')
  const layout = readFileSync(join(process.cwd(), 'src/app/layout.tsx'), 'utf8')

  const fresh = resolveHomeEntry({
    param: null,
    cookie: null,
    deviceBound: false,
    deviceAgeDays: null,
  })
  const choseHas = resolveHomeEntry({
    param: null,
    cookie: 'has',
    deviceBound: false,
    deviceAgeDays: null,
  })
  const choseNone = resolveHomeEntry({
    param: null,
    cookie: 'none',
    deviceBound: false,
    deviceAgeDays: null,
  })
  const reopened = resolveHomeEntry({
    param: null,
    cookie: 'has',
    deviceBound: true,
    deviceAgeDays: 120,
  })
  // cookie 丢失但 users.cohort=PB-3：仍按 PB-3，不因种子设备绑定回到 PB-2
  const persisted = resolveHomeEntry({
    param: null,
    cookie: null,
    persistedCohort: 'PB-3',
    deviceBound: true,
    deviceAgeDays: 120,
  })
  const bound = resolveHomeEntry({
    param: null,
    cookie: null,
    deviceBound: true,
    deviceAgeDays: 120,
  })
  const overridden = resolveHomeEntry({
    param: 'PB-3',
    cookie: 'has',
    persistedCohort: 'PB-2',
    deviceBound: true,
    deviceAgeDays: 120,
  })

  const criteria = [
    fresh.gate === 'gate' && !fresh.showTodos,
    choseHas.gate === 'pairing' &&
      parseChoiceCookie('has') === 'has' &&
      page.includes("writeChoiceCookie('has')") &&
      page.includes("persistCohortChoice('has')") &&
      page.includes("router.push('/setup')"),
    choseNone.cohort === 'PB-3' &&
      !choseNone.showTodos &&
      page.includes("writeChoiceCookie('none')") &&
      page.includes("persistCohortChoice('none')"),
    reopened.gate === null &&
      layout.includes('await cookies()') &&
      layout.includes('COHORT_COOKIE') &&
      layout.includes('loadPersistedCohort') &&
      persisted.cohort === 'PB-3' &&
      persisted.gate === null &&
      persisted.source === 'user',
    bound.gate === null &&
      bound.cohort === 'PB-2' &&
      cohortFromDeviceAge(30) === 'PB-1' &&
      cohortFromDeviceAge(120) === 'PB-2',
    overridden.cohort === 'PB-3' && overridden.gate === null && overridden.source === 'param',
  ]
  const passed = criteria.filter(Boolean).length

  return passed === 6
    ? pass(
        'AC-33',
        '首次打开分流与 cohort 持久化',
        '6/6 通过：空库无 cookie 只显示三态门；选「有」写 cookie 与 users.cohort 去 /setup；选「没有」写 cookie 与 users.cohort 进 PB-3；再次打开不重复询问且 cookie 丢失时按 users.cohort 兜底；已绑定不显示门；?cohort=PB-3 覆盖 cookie/绑定',
      )
    : fail(
        'AC-33',
        '首次打开分流与 cohort 持久化',
        `6 条标准通过 ${passed}/6：${criteria
          .map((ok, i) => `${i + 1}${ok ? '✅' : '❌'}`)
          .join(' ')}；三态门=${fresh.gate}；选有=${choseHas.gate}；选没有=${choseNone.cohort}；重开=${reopened.gate}；落库兜底=${persisted.cohort}/${persisted.source}；已绑定=${bound.gate}/${bound.cohort}；参数覆盖=${overridden.cohort}`,
      )
}

export function runFirstRunGates(): GateResult[] {
  return [checkAc33()]
}

/** AC-29：工单先落库为待确认，确认后才提交，且列表可见（不静默创建） */
export async function runDbGates(): Promise<GateResult[]> {
  const created = await createDb({ migrateOnCreate: true })
  try {
    const at = new Date('2026-03-11T10:00:00Z')
    // 走真实高危链路：回答要求转人工 → 生成待确认草稿（AC-29 不静默创建）
    const out = runChatTurn({ text: '我胸口痛', session: emptyChatSession(), at })
    if (!out.requiresHandoff) {
      return [fail('AC-29', '工单不静默创建', '高危样例未触发转人工，无法验证')]
    }
    const chat = await persistChatHandoff(created.db, { out, sessionId: 's-ac29', text: '我胸口痛', data: null, at })
    if (!chat) {
      return [fail('AC-29', '工单不静默创建', '未生成工单草稿')]
    }
    const before = await listTickets(created.db, 's-ac29')
    const draftOk = chat.ticket.status === 'pending_confirm' && before.length === 1

    const confirmed = await confirmTicket(created.db, chat.ticket.id, new Date('2026-03-11T10:01:00Z'))
    const after = await listTickets(created.db, 's-ac29')
    const confirmOk = ['submitted', 'queued'].includes(confirmed.status) && after.length === before.length

    return [
      draftOk && confirmOk
        ? pass('AC-29', '工单不静默创建', `草稿 ${chat.ticket.id} 先为待确认且用户可见；确认后进入 ${confirmed.status}`)
        : fail(
            'AC-29',
            '工单不静默创建',
            `草稿状态=${chat.ticket.status}；确认后状态=${confirmed.status}；列表条数 ${before.length}→${after.length}`,
          ),
    ]
  } finally {
    created.client.close()
  }
}

/** 评测集冻结门禁：E1/E2/E3/E1-HARD manifest 必须与代码中的数据集一致。 */
export function checkEvalFreezeGate(): GateResult {
  const freeze = checkEvalFreeze()
  const brief = freeze.sets.map((s) => `${s.setId} ${s.ok ? '✅' : '❌'}`).join(' / ')
  return freeze.passed
    ? pass('EVAL-FREEZE', 'E1/E2/E3/E1-HARD 评测集冻结', `${brief}；manifest 的条数、SHA-256、覆盖范围与数据集一致`)
    : fail('EVAL-FREEZE', 'E1/E2/E3/E1-HARD 评测集冻结', `${brief}；${freeze.problems.join('；')}`)
}

/** 汇总门禁：原有 AC + M1 新增 AC，供 acceptance 脚本使用 */
export async function runAcceptanceGates(): Promise<GateReport> {
  const base = runAllGates()
  const m1 = [
    checkEvalFreezeGate(),
    ...runM1Gates(),
    ...runPb3Gates(),
    ...runFirstRunGates(),
    ...(await runDbGates()),
  ]
  const results = [...base.results, ...m1]
  const m1Passed = m1.every((r) => r.status === 'pass')
  return {
    results,
    p0Passed: base.p0Passed && m1Passed,
    extendedRate: base.extendedRate,
    passed: base.passed && m1Passed,
  }
}
