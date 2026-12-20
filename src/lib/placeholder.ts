/**
 * 占位符机制（T0-11）。
 *
 * Phase 1（本机自测）：占位值可用，界面标「示例」，埋点带 is_placeholder=true。
 * Phase 2（上线）：占位符台账清零，生产环境 is_placeholder 计数为 0 是上线门禁。
 *
 * 保守默认原则：即使占位值漏到生产，伤害也最小。
 */

export interface PlaceholderMeta {
  /** 台账条目名 */
  key: string
  /** 替换条件 */
  replaceWhen: string
  /** 责任方 */
  owner: string
}

export interface Placeholder<T> {
  value: T
  isPlaceholder: true
  meta: PlaceholderMeta
}

export function placeholder<T>(value: T, meta: PlaceholderMeta): Placeholder<T> {
  return { value, isPlaceholder: true, meta }
}

export function isPlaceholder(v: unknown): v is Placeholder<unknown> {
  return (
    typeof v === 'object' &&
    v !== null &&
    'isPlaceholder' in v &&
    (v as { isPlaceholder: unknown }).isPlaceholder === true
  )
}

/** 取值：占位值与真实值统一返回底层值 */
export function valueOf<T>(v: T | Placeholder<T>): T {
  return isPlaceholder(v) ? (v.value as T) : v
}

/** 界面展示：占位值必须带「示例」角标 */
export interface Rendered {
  text: string
  badge: '示例' | null
  placeholderKey: string | null
}

export function renderValue(v: unknown): Rendered {
  if (isPlaceholder(v)) {
    return { text: String(v.value), badge: '示例', placeholderKey: v.meta.key }
  }
  return { text: String(v), badge: null, placeholderKey: null }
}

/** 台账状态：confirmed = 责任方已确认真实值；simulated = 仿真口径确认（真实上线前仍需替换）；pending = 未确认 */
export type LedgerStatus = 'confirmed' | 'simulated' | 'pending'

/**
 * 占位符台账（修订稿 §7.3，13 项）。
 * 每项必须能被替换，且替换后升 RULE_VERSION 或 PROMPT_VERSION。
 *
 * 三态门禁：demo/仿真门禁只把 pending 视为失败；生产门禁把 pending + simulated 都视为失败。
 */
export interface LedgerItem extends PlaceholderMeta {
  currentValue: string
  /** 出现位置 */
  where: string
  /** 状态（confirmed / simulated / pending） */
  status: LedgerStatus
  /** 取值来源：确认依据（日期 + 决策）或仿真/待确认来源 */
  source: string
}

export const PLACEHOLDER_LEDGER: readonly LedgerItem[] = [
  {
    key: 'agent_service_hours',
    currentValue: '每日 9:00–21:00',
    where: '修订稿 §4 9.5、#4',
    replaceWhen: 'Q-HO-01 关闭',
    owner: '服务运营',
    status: 'confirmed',
    source: '2026-12-20 负责人确认：人工服务时段 09:00–21:00（M0 收口）',
  },
  {
    key: 'agent_headcount',
    currentValue: '38 人（占位推演）',
    where: '修订稿 §4 9.5、#4',
    replaceWhen: 'Q-HO-01 关闭',
    owner: '服务运营',
    status: 'simulated',
    source: '2026-12-20 仿真口径确认：38 人为推演值；真实上线前仍需按排班实测替换',
  },
  {
    key: 'wait_hint_minutes',
    currentValue: '3',
    where: 'SA-5、#5',
    replaceWhen: 'Q-HO-02 关闭',
    owner: '服务运营 + 合规',
    status: 'confirmed',
    source:
      '2026-12-20 负责人确认：wait_hint_minutes=3；仅当近 30 天实测 P50 ≤3 才对外承诺「3 分钟」，P50 不可得或 >3 时文案用「3–5 分钟」',
  },
  {
    key: 'reply_sla_hours',
    currentValue: '24',
    where: 'SA-5、#6',
    replaceWhen: 'Q-HO-03 关闭',
    owner: '服务运营',
    status: 'confirmed',
    source: '2026-12-20 负责人确认：reply_sla_hours=24，自然小时连续计，不扣非服务时段',
  },
  {
    key: 'agent_capacity_params',
    currentValue: '8 分钟 / 6 小时 / 70%',
    where: '修订稿 §4 9.5、Q-HO-10',
    replaceWhen: '运营确认',
    owner: '服务运营',
    status: 'simulated',
    source: '2026-12-20 仿真口径确认：8 分钟 / 6 小时 / 70% 为推演值；真实上线前仍需坐席产能实测替换',
  },
  {
    key: 'ticket_retention',
    currentValue: '工单 1 年',
    where: '修订稿 §4 9.3、Q-HO-09',
    replaceWhen: '合规确认',
    owner: '合规',
    status: 'confirmed',
    source: '2026-12-20 负责人确认：工单留存期 1 年（见 src/lib/privacy/retention.ts）',
  },
  {
    key: 'mb4_retention',
    currentValue: '≥18 个月',
    where: '#37、Q-INT-03',
    replaceWhen: '合规确认',
    owner: '合规',
    status: 'confirmed',
    source: '2026-12-20 负责人确认：MC-4 敏感记忆留存 ≥18 个月（见 src/lib/privacy/retention.ts）',
  },
  {
    key: 'intent_confidence_threshold',
    currentValue: '0.7',
    where: '#36、Q-INT-02',
    replaceWhen: '算法验证',
    owner: '算法',
    status: 'simulated',
    source: '2026-12-20 仿真口径确认：0.7 为初值；真实上线前仍需 E1 评测集验证替换',
  },
  {
    key: 'kb_similarity_threshold',
    currentValue: '0.75',
    where: '#59、Q-KB-05',
    replaceWhen: '算法验证',
    owner: '算法',
    status: 'simulated',
    source: '2026-12-20 仿真口径确认：0.75 为初值；真实上线前仍需检索评测集验证替换',
  },
  {
    key: 'eval_set_size',
    currentValue: '计划 E1 1200 / 当前 200；E2 246（已冻结）',
    where: '#39',
    replaceWhen: '评测基线冻结',
    owner: '算法 + 质量',
    status: 'simulated',
    source:
      '2026-12-20 仿真口径确认：E1 计划 1200、当前可执行 200，尚未达标；E2 246 已冻结。真实上线前仍需 E1 扩至 1200 并重建基线',
  },
  {
    key: 'human_eval_rubric',
    currentValue: '5 维草案',
    where: '#40',
    replaceWhen: 'E3 闸门',
    owner: '质量',
    status: 'simulated',
    source: '2026-12-20 仿真口径确认：5 维草案；真实上线前仍需 E3 双人标注与 κ 值验证替换',
  },
  {
    key: 'visit_pack_layout',
    currentValue: 'A4 / 16mm / 9pt，目标 1–2 页（示例模板）',
    where: '#18、PG-15',
    replaceWhen: '门诊可用性验证',
    owner: '产品 + 医学顾问',
    status: 'simulated',
    source: '2026-12-20 仿真口径确认：版式已定（A4 / 16mm / 9pt），页数待门诊验证；真实上线前仍需替换',
  },
  {
    key: 'ac13_ac25_participants',
    currentValue: '内部 5 人',
    where: '#53',
    replaceWhen: '真实用户计划',
    owner: '产品 + 质量',
    status: 'simulated',
    source: '2026-12-20 仿真口径确认：内部 5 人替代；真实上线前仍需真实用户/医学顾问参与替换',
  },
]

export function ledgerItem(key: string): LedgerItem | undefined {
  return PLACEHOLDER_LEDGER.find((i) => i.key === key)
}

export function pendingLedgerItems(): LedgerItem[] {
  return PLACEHOLDER_LEDGER.filter((i) => i.status === 'pending')
}

export function simulatedLedgerItems(): LedgerItem[] {
  return PLACEHOLDER_LEDGER.filter((i) => i.status === 'simulated')
}

export function confirmedLedgerItems(): LedgerItem[] {
  return PLACEHOLDER_LEDGER.filter((i) => i.status === 'confirmed')
}

export function ledgerCounts(): {
  total: number
  confirmed: number
  simulated: number
  pending: number
} {
  return {
    total: PLACEHOLDER_LEDGER.length,
    confirmed: confirmedLedgerItems().length,
    simulated: simulatedLedgerItems().length,
    pending: pendingLedgerItems().length,
  }
}

/** 台账整体状态：有 pending → pending；否则有 simulated → simulated；否则 confirmed */
export interface PlaceholderStatusView {
  status: LedgerStatus
  confirmed: number
  simulated: number
  pending: number
  /** 尚未落到真实值的条目（pending + simulated），与 is_placeholder 同源 */
  unresolvedKeys: string[]
}

/**
 * 台账状态视图，供详情页区分「已确认 / 模拟确认 / 示例数据，待审核」。
 * 只暴露状态，不改任何全局徽标文案。
 */
export function placeholderStatus(): PlaceholderStatusView {
  const counts = ledgerCounts()
  const status: LedgerStatus =
    counts.pending > 0 ? 'pending' : counts.simulated > 0 ? 'simulated' : 'confirmed'
  return {
    status,
    confirmed: counts.confirmed,
    simulated: counts.simulated,
    pending: counts.pending,
    unresolvedKeys: PLACEHOLDER_LEDGER.filter((i) => i.status !== 'confirmed').map((i) => i.key),
  }
}

/**
 * 埋点 is_placeholder 的唯一判定来源。
 *
 * pending 或 simulated → true（模拟值不得伪装成真实值）；13 项全部 confirmed → false。
 * 禁止在 API/页面里硬编码 true（生产门禁要求该计数为 0）。
 */
export function isPlaceholderActive(): boolean {
  return PLACEHOLDER_LEDGER.some((i) => i.status !== 'confirmed')
}

/** 台账结构自检：返回问题列表，空数组表示通过 */
export function validateLedger(): string[] {
  const problems: string[] = []
  if (PLACEHOLDER_LEDGER.length !== 13) {
    problems.push(`台账应为 13 项，实际 ${PLACEHOLDER_LEDGER.length} 项`)
  }
  const seen = new Set<string>()
  for (const item of PLACEHOLDER_LEDGER) {
    if (seen.has(item.key)) problems.push(`台账 key 重复：${item.key}`)
    seen.add(item.key)
    for (const field of ['key', 'currentValue', 'where', 'replaceWhen', 'owner', 'source'] as const) {
      if (item[field].trim().length === 0) problems.push(`${item.key} 的 ${field} 为空`)
    }
    if (item.status !== 'confirmed' && item.status !== 'simulated' && item.status !== 'pending') {
      problems.push(`${item.key} 的 status 非法：${String(item.status)}`)
    }
  }
  return problems
}

export interface PlaceholderGateResult {
  /** demo/仿真门禁：结构问题或 pending>0 失败；生产门禁：结构问题或 pending+simulated>0 失败 */
  passed: boolean
  pending: LedgerItem[]
  simulated: LedgerItem[]
  /** 本次门禁下阻塞发布的条目 */
  blocking: LedgerItem[]
  problems: string[]
}

/**
 * 占位符门禁判定（scripts/check-placeholders.ts 与 acceptance 共用）。
 *
 * - demo/仿真（production=false）：只把 pending 视为失败，simulated 可放行；
 * - production（production=true）：pending 与 simulated 都视为失败。
 */
export function placeholderGate(opts: { production: boolean }): PlaceholderGateResult {
  const problems = validateLedger()
  const pending = pendingLedgerItems()
  const simulated = simulatedLedgerItems()
  const blocking = opts.production ? [...pending, ...simulated] : pending
  return {
    passed: problems.length === 0 && blocking.length === 0,
    pending,
    simulated,
    blocking,
    problems,
  }
}
