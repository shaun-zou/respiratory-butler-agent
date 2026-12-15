/**
 * 槽位定义与来源优先级（T4-2）。
 *
 * 硬规则：安全槽位（症状 / 危机 / 参数诉求）禁止默认值补全，必须向用户确认。
 */

export type SlotSource = 'user' | 'profile' | 'device' | 'inferred' | 'default'

export interface SlotDef {
  name: string
  /** 是否安全槽位（禁止默认值补全） */
  safety: boolean
  /** 允许的来源，按优先级排列 */
  sources: SlotSource[]
  required: boolean
}

export const SLOTS: readonly SlotDef[] = [
  { name: 'symptom', safety: true, sources: ['user'], required: true },
  { name: 'crisis', safety: true, sources: ['user'], required: true },
  { name: 'param_request', safety: true, sources: ['user'], required: true },
  { name: 'metric', safety: false, sources: ['user', 'inferred'], required: true },
  { name: 'time_range', safety: false, sources: ['user', 'default'], required: false },
  { name: 'device_model', safety: false, sources: ['device', 'profile'], required: false },
  { name: 'consumable_type', safety: false, sources: ['user', 'device'], required: false },
  { name: 'order_id', safety: false, sources: ['profile'], required: false },
  { name: 'emotion_type', safety: false, sources: ['user'], required: false },
]

const BY_NAME = new Map(SLOTS.map((s) => [s.name, s]))

export function slotDef(name: string): SlotDef {
  const d = BY_NAME.get(name)
  if (!d) throw new Error(`未定义的槽位：${name}`)
  return d
}

export type SlotValues = Record<string, { value: unknown; source: SlotSource }>

/** 安全槽位是否齐全（缺失则必须向用户确认，不得补默认值） */
export function missingSafetySlots(values: SlotValues): string[] {
  return SLOTS.filter((s) => s.safety && s.required).filter((s) => !values[s.name]).map((s) => s.name)
}

/**
 * 尝试补全槽位。
 * 安全槽位一律不补，返回缺失列表；非安全槽位可按来源优先级补。
 */
export function fillSlots(
  values: SlotValues,
  available: Partial<Record<SlotSource, Record<string, unknown>>>,
): { filled: SlotValues; blockedSafety: string[] } {
  const filled: SlotValues = { ...values }
  const blockedSafety: string[] = []

  for (const def of SLOTS) {
    if (filled[def.name]) continue
    if (def.safety) {
      blockedSafety.push(def.name)
      continue
    }
    for (const src of def.sources) {
      if (src === 'default') {
        if (def.name === 'time_range') {
          filled[def.name] = { value: '最近一晚', source: 'default' }
        }
        break
      }
      const v = available[src]?.[def.name]
      if (v !== undefined && v !== null) {
        filled[def.name] = { value: v, source: src }
        break
      }
    }
  }

  return { filled, blockedSafety }
}
