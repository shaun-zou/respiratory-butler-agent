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

/** 台账状态：confirmed = 责任方已确认；pending = 仍为占位（生产门禁未过） */
export type LedgerStatus = 'confirmed' | 'pending'

/**
 * 占位符台账（修订稿 §7.3，13 项）。
 * 每项必须能被替换，且替换后升 RULE_VERSION 或 PROMPT_VERSION。
 */
export interface LedgerItem extends PlaceholderMeta {
  currentValue: string
  /** 出现位置 */
  where: string
  /** 状态（confirmed / pending），生产环境 pending>0 即门禁失败 */
  status: LedgerStatus
  /** 取值来源：确认依据（日期 + 决策）或待确认来源 */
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
    status: 'pending',
    source: '修订稿 §7.3 初始占位，待服务运营确认排班规模',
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
    status: 'pending',
    source: '修订稿 §7.3 初始占位，待服务运营给出坐席产能实测值',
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
    status: 'pending',
    source: '修订稿 §7.3 初始占位，待算法用 E1 评测集验证后给出阈值',
  },
  {
    key: 'kb_similarity_threshold',
    currentValue: '0.75',
    where: '#59、Q-KB-05',
    replaceWhen: '算法验证',
    owner: '算法',
    status: 'pending',
    source: '修订稿 §7.3 初始占位，待算法用检索评测集验证后给出阈值',
  },
  {
    key: 'eval_set_size',
    currentValue: 'E1 1200 / E2 240',
    where: '#39',
    replaceWhen: '评测基线冻结',
    owner: '算法 + 质量',
    status: 'pending',
    source: '修订稿 §7.3 初始占位，待评测集 v1 冻结',
  },
  {
    key: 'human_eval_rubric',
    currentValue: '5 维草案',
    where: '#40',
    replaceWhen: 'E3 闸门',
    owner: '质量',
    status: 'pending',
    source: '修订稿 §7.3 初始占位，待 E3 双人标注与 κ 值验证',
  },
  {
    key: 'visit_pack_layout',
    currentValue: 'A4 / 16mm / 9pt，目标 1–2 页（示例模板）',
    where: '#18、PG-15',
    replaceWhen: '门诊可用性验证',
    owner: '产品 + 医学顾问',
    status: 'pending',
    source: '口径裁决 Q6：版式已定 A4/16mm/9pt，页数仍为示例模板，待门诊可用性验证',
  },
  {
    key: 'ac13_ac25_participants',
    currentValue: '内部 5 人',
    where: '#53',
    replaceWhen: '真实用户计划',
    owner: '产品 + 质量',
    status: 'pending',
    source: '修订稿 §7.3 初始占位，待真实用户/医学顾问参与计划',
  },
]

export function ledgerItem(key: string): LedgerItem | undefined {
  return PLACEHOLDER_LEDGER.find((i) => i.key === key)
}

export function pendingLedgerItems(): LedgerItem[] {
  return PLACEHOLDER_LEDGER.filter((i) => i.status === 'pending')
}

export function confirmedLedgerItems(): LedgerItem[] {
  return PLACEHOLDER_LEDGER.filter((i) => i.status === 'confirmed')
}

export function ledgerCounts(): { total: number; confirmed: number; pending: number } {
  const confirmed = confirmedLedgerItems().length
  return { total: PLACEHOLDER_LEDGER.length, confirmed, pending: PLACEHOLDER_LEDGER.length - confirmed }
}

/**
 * 埋点 is_placeholder 的唯一判定来源。
 *
 * 台账仍有 pending 项 → true；台账全部 confirmed → false。
 * 禁止在 API/页面里硬编码 true（生产门禁要求该计数为 0）。
 */
export function isPlaceholderActive(): boolean {
  return pendingLedgerItems().length > 0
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
    if (item.status !== 'confirmed' && item.status !== 'pending') {
      problems.push(`${item.key} 的 status 非法：${String(item.status)}`)
    }
  }
  return problems
}

export interface PlaceholderGateResult {
  /** 结构问题必失败；生产环境 pending>0 失败 */
  passed: boolean
  pending: LedgerItem[]
  problems: string[]
}

/** 占位符门禁判定（scripts/check-placeholders.ts 与 acceptance 共用） */
export function placeholderGate(opts: { production: boolean }): PlaceholderGateResult {
  const problems = validateLedger()
  const pending = pendingLedgerItems()
  const passed = problems.length === 0 && (!opts.production || pending.length === 0)
  return { passed, pending, problems }
}
