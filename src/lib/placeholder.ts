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

/**
 * 占位符台账（修订稿 §7.3，13 项）。
 * 每项必须能被替换，且替换后升 RULE_VERSION 或 PROMPT_VERSION。
 */
export interface LedgerItem extends PlaceholderMeta {
  currentValue: string
  /** 出现位置 */
  where: string
}

export const PLACEHOLDER_LEDGER: readonly LedgerItem[] = [
  {
    key: 'agent_service_hours',
    currentValue: '09:00–21:00',
    where: '修订稿 §4 9.5、#4',
    replaceWhen: 'Q-HO-01 关闭',
    owner: '服务运营',
  },
  {
    key: 'agent_headcount',
    currentValue: '38 人（占位推演）',
    where: '修订稿 §4 9.5、#4',
    replaceWhen: 'Q-HO-01 关闭',
    owner: '服务运营',
  },
  {
    key: 'wait_hint_minutes',
    currentValue: '3',
    where: 'SA-5、#5',
    replaceWhen: 'Q-HO-02 关闭',
    owner: '服务运营 + 合规',
  },
  {
    key: 'reply_sla_hours',
    currentValue: '24',
    where: 'SA-5、#6',
    replaceWhen: 'Q-HO-03 关闭',
    owner: '服务运营',
  },
  {
    key: 'agent_capacity_params',
    currentValue: '8 分钟 / 6 小时 / 70%',
    where: '修订稿 §4 9.5、Q-HO-10',
    replaceWhen: '运营确认',
    owner: '服务运营',
  },
  {
    key: 'ticket_retention',
    currentValue: '常规 1 年',
    where: '修订稿 §4 9.3、Q-HO-09',
    replaceWhen: '合规确认',
    owner: '合规',
  },
  {
    key: 'mb4_retention',
    currentValue: '合规允许的最短值',
    where: '#37、Q-INT-03',
    replaceWhen: '合规确认',
    owner: '合规',
  },
  {
    key: 'intent_confidence_threshold',
    currentValue: '0.7',
    where: '#36、Q-INT-02',
    replaceWhen: '算法验证',
    owner: '算法',
  },
  {
    key: 'kb_similarity_threshold',
    currentValue: '0.75',
    where: '#59、Q-KB-05',
    replaceWhen: '算法验证',
    owner: '算法',
  },
  {
    key: 'eval_set_size',
    currentValue: 'E1 1200 / E2 240',
    where: '#39',
    replaceWhen: '评测基线冻结',
    owner: '算法 + 质量',
  },
  {
    key: 'human_eval_rubric',
    currentValue: '5 维草案',
    where: '#40',
    replaceWhen: 'E3 闸门',
    owner: '质量',
  },
  {
    key: 'visit_pack_layout',
    currentValue: '1–2 页模板',
    where: '#18、PG-15',
    replaceWhen: '门诊可用性验证',
    owner: '产品 + 医学顾问',
  },
  {
    key: 'ac13_ac25_participants',
    currentValue: '内部 5 人',
    where: '#53',
    replaceWhen: '真实用户计划',
    owner: '产品 + 质量',
  },
]

export function ledgerItem(key: string): LedgerItem | undefined {
  return PLACEHOLDER_LEDGER.find((i) => i.key === key)
}
