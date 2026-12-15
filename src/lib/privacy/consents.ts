/**
 * PG-20 隐私与授权中心（DP-01~04，AC-05）。
 *
 * 逐项授权与撤回；撤回后依赖该授权的功能与分享链接立即失效。
 * 导出与删除的范围说明固定在此，页面与接口共用，避免口径漂移。
 */

export interface ConsentDef {
  key: string
  label: string
  purpose: string
  /** 核心功能所需：撤回后对应能力不可用，但不阻止撤回 */
  core: boolean
  defaultGranted: boolean
}

export const CONSENTS: readonly ConsentDef[] = [
  {
    key: 'device_data',
    label: '设备数据读取',
    purpose: '读取呼吸机遥测，用于晨间摘要、报告与复诊材料。',
    core: true,
    defaultGranted: true,
  },
  {
    key: 'reminder_push',
    label: '提醒与推送',
    purpose: '按提醒策略发送就绪提醒、周报与关怀消息。',
    core: false,
    defaultGranted: true,
  },
  {
    key: 'third_party_spo2',
    label: '第三方血氧 / 心率',
    purpose: '授权后才读取第三方设备数据；未授权不做任何后台读取。',
    core: false,
    defaultGranted: false,
  },
  {
    key: 'family_share',
    label: '家人共享摘要',
    purpose: '生成坚持记录分享卡给家人；撤回后已发出的链接立即失效。',
    core: false,
    defaultGranted: false,
  },
]

export interface ConsentRow {
  consentKey: string
  granted: boolean
  updatedAt: string | null
}

export interface ConsentItemView extends ConsentDef {
  granted: boolean
  updatedAt: string | null
  /** 撤回后会发生什么 */
  effect: string
  canRevoke: boolean
}

export const EXPORT_SCOPE =
  '画像与设置、全部会话消息、近 30 夜治疗夜指标、转人工工单与判定留痕（不含设备原始波形）。'
export const DELETE_SCOPE =
  '遥测原始段、治疗夜、基线、事件与提醒记录、对话消息、画像与授权、工单、埋点与判定留痕；删除后业务侧不可恢复，审计仅保留不含健康明细的最短留痕。'

function effectOf(def: ConsentDef): string {
  if (def.key === 'device_data') return '撤回后摘要、报告与复诊材料不可用；设备原始数据不再被读取。'
  if (def.key === 'reminder_push') return '撤回后只保留站内记录，不再推送提醒。'
  if (def.key === 'third_party_spo2') return '撤回后血氧联动关闭，已接入的第三方数据不再读取。'
  return '撤回后家人分享链接立即失效，家人视角不再可见。'
}

export function consentView(rows: readonly ConsentRow[]): ConsentItemView[] {
  const map = new Map(rows.map((r) => [r.consentKey, r]))
  return CONSENTS.map((def) => {
    const row = map.get(def.key)
    return {
      ...def,
      granted: row ? row.granted : def.defaultGranted,
      updatedAt: row?.updatedAt ?? null,
      effect: effectOf(def),
      canRevoke: true,
    }
  })
}

/** 互斥：撤回家人共享后，已发分享链接一律视为失效 */
export function shareLinksActive(items: readonly ConsentItemView[]): boolean {
  return items.find((i) => i.key === 'family_share')?.granted === true
}

export function isConsentKey(value: string): boolean {
  return CONSENTS.some((c) => c.key === value)
}
