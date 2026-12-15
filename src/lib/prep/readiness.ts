/**
 * PG-09 睡前就绪清单（FR-PREP-10，Q9 裁决）。
 *
 * 对外 3 条（3 组），每条一个勾选；5 个检查点降为条内提示，不单独占勾选项。
 * 组完成 = 组内全部检查点完成；勾选组即把组内全部置为完成，取消即全部清除。
 * 已完成项 24 小时内不重复提醒（仍按子项记录，口径不变）。
 * 状态由客户端持久化（localStorage），判定为纯函数，便于测试与后续上云替换。
 */

export type ReadinessItemId = 'water' | 'mask' | 'headband' | 'battery' | 'tube'

export interface ReadinessItemDef {
  id: ReadinessItemId
  label: string
  hint: string
  /** 人工确认项（设备离线时仍保留） */
  manual: boolean
}

export const READINESS_ITEMS: readonly ReadinessItemDef[] = [
  { id: 'water', label: '水位', hint: '湿化器加纯净水，别超过刻度线。', manual: true },
  { id: 'mask', label: '面罩', hint: '面罩清洁并晾干，密封垫没有变形。', manual: true },
  { id: 'headband', label: '头带', hint: '头带能塞进一根手指就合适。', manual: true },
  { id: 'battery', label: '电量', hint: '设备电量够今晚使用，或电源已接好。', manual: false },
  { id: 'tube', label: '管路', hint: '管路接紧，没有折压和积水。', manual: false },
]

export const READINESS_SUPPRESS_MS = 24 * 3600 * 1000

/**
 * 3 条 = 3 组 5 检查点（FR-PREP-10，Q9）。
 * 分组即对外条目，不增减检查点，也不改 24 小时抑制口径。
 */
export type ReadinessGroupId = 'water_supply' | 'mask_headband' | 'tube_power'

export interface ReadinessGroupDef {
  id: ReadinessGroupId
  label: string
  /** 条内提示：5 个检查点降级为提示文字 */
  hint: string
  itemIds: readonly ReadinessItemId[]
}

export const READINESS_GROUPS: readonly ReadinessGroupDef[] = [
  {
    id: 'water_supply',
    label: '水与耗材',
    hint: '湿化器加纯净水，别超过刻度线；滤棉/耗材到期时本条改为耗材提醒。',
    itemIds: ['water'],
  },
  {
    id: 'mask_headband',
    label: '面罩与头带',
    hint: '面罩清洁并晾干，密封垫没有变形；头带能塞进一根手指就合适。',
    itemIds: ['mask', 'headband'],
  },
  {
    id: 'tube_power',
    label: '管路与电源',
    hint: '管路接紧，没有折压和积水；电量够今晚使用，或电源已接好。',
    itemIds: ['battery', 'tube'],
  },
]

/** 对外条数：3 条（3 组），首页与页面计数都用这个常量 */
export const READINESS_ROW_TOTAL = READINESS_GROUPS.length

export interface ReadinessState {
  /** itemId → 完成时间（ISO） */
  completed: Record<string, string>
}

export interface ReadinessItemView extends ReadinessItemDef {
  done: boolean
  /** 24 小时内已完成：不再重复提醒 */
  suppressed: boolean
  completedAt: string | null
}

export interface ReadinessView {
  items: ReadinessItemView[]
  doneCount: number
  remaining: number
  allDone: boolean
  /** 对外的 3 条（组）完成数；组完成 = 组内全部完成（Q9） */
  rowDoneCount: number
  rowTotal: number
  /** 全绿一句话（FR-PREP-10） */
  summary: string
}

export function emptyReadiness(): ReadinessState {
  return { completed: {} }
}

function parseTime(value: string | undefined): number | null {
  if (!value) return null
  const t = new Date(value).getTime()
  return Number.isNaN(t) ? null : t
}

export function readinessView(state: ReadinessState, now: Date = new Date()): ReadinessView {
  const items: ReadinessItemView[] = READINESS_ITEMS.map((def) => {
    const raw = state.completed[def.id]
    const at = parseTime(raw)
    const fresh = at !== null && now.getTime() - at >= 0 && now.getTime() - at < READINESS_SUPPRESS_MS
    return {
      ...def,
      done: fresh,
      suppressed: fresh,
      completedAt: fresh && raw ? raw : null,
    }
  })
  const doneCount = items.filter((i) => i.done).length
  const remaining = items.length - doneCount
  const rowDoneCount = READINESS_GROUPS.filter((g) =>
    g.itemIds.every((id) => items.find((i) => i.id === id)?.done === true),
  ).length
  const rowRemaining = READINESS_ROW_TOTAL - rowDoneCount
  return {
    items,
    doneCount,
    remaining,
    allDone: remaining === 0,
    rowDoneCount,
    rowTotal: READINESS_ROW_TOTAL,
    summary: remaining === 0 ? '今天可以了。' : `还有 ${rowRemaining} 条没确认。`,
  }
}

/** 勾选 / 取消勾选；取消时删除记录，不做软删除 */export function toggleReadiness(
  state: ReadinessState,
  id: ReadinessItemId,
  now: Date = new Date(),
): ReadinessState {
  const next = { ...state.completed }
  if (next[id]) delete next[id]
  else next[id] = now.toISOString()
  return { completed: next }
}

export interface ReadinessGroupView {
  id: ReadinessGroupId
  label: string
  hint: string
  items: ReadinessItemView[]
  doneCount: number
  total: number
  /** 组完成 = 组内全部完成（Q9：组即对外的一条） */
  done: boolean
}

/** 按 3 条（3 组 5 检查点）展示；只重排顺序，不改检查点的状态与抑制口径 */
export function groupReadiness(view: ReadinessView): ReadinessGroupView[] {
  return READINESS_GROUPS.map((group) => {
    const items = group.itemIds
      .map((id) => view.items.find((item) => item.id === id))
      .filter((item): item is ReadinessItemView => item !== undefined)
    return {
      id: group.id,
      label: group.label,
      hint: group.hint,
      items,
      doneCount: items.filter((item) => item.done).length,
      total: items.length,
      done: items.length > 0 && items.every((item) => item.done),
    }
  })
}

/** 组级勾选：组内全部置为完成；取消则组内全部清除（Q9） */
export function toggleReadinessGroup(
  state: ReadinessState,
  id: ReadinessGroupId,
  now: Date = new Date(),
): ReadinessState {
  const group = READINESS_GROUPS.find((g) => g.id === id)
  if (!group) return state
  const view = readinessView(state, now)
  const allDone = group.itemIds.every((itemId) => view.items.find((i) => i.id === itemId)?.done === true)
  const next = { ...state.completed }
  for (const itemId of group.itemIds) {
    if (allDone) delete next[itemId]
    else next[itemId] = now.toISOString()
  }
  return { completed: next }
}

/** 解析 localStorage 原始值；坏数据一律回到空状态，不抛错 */
export function parseReadiness(raw: string | null): ReadinessState {
  if (!raw) return emptyReadiness()
  try {
    const parsed = JSON.parse(raw) as { completed?: unknown }
    if (!parsed || typeof parsed !== 'object' || !parsed.completed || typeof parsed.completed !== 'object') {
      return emptyReadiness()
    }
    const completed: Record<string, string> = {}
    for (const [key, value] of Object.entries(parsed.completed as Record<string, unknown>)) {
      if (typeof value === 'string' && parseTime(value) !== null) completed[key] = value
    }
    return { completed }
  } catch {
    return emptyReadiness()
  }
}

export function serializeReadiness(state: ReadinessState): string {
  return JSON.stringify(state)
}

export const READINESS_STORAGE_KEY = 'resp-readiness'
