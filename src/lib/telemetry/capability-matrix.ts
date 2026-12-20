/**
 * 机型能力矩阵（DR-02，Phase 1 模拟版）。
 *
 * 真实厂商字段字典尚未收到，这里只覆盖现有模拟机型，明确标注「模拟能力矩阵」，
 * 不把模拟值当成真实机型结论。规则：
 * - 能力为 false 的字段一律写 "unsupported"，禁止用 0 / -1 / "" 冒充；
 * - 页面只能显示「本机型不支持 / 未上报」，不得推测数值；
 * - 真实机型接入时替换本文件，保持 `capabilitiesForModel` 接口不变。
 */

import { UNSUPPORTED, type TelemetrySegment } from '@/lib/telemetry/fields'

export type CapabilityKey = 'leak' | 'spo2' | 'position' | 'pressure'

export type DeviceCapabilities = Record<CapabilityKey, boolean>

export interface CapabilityModel {
  model: string
  label: string
  capabilities: DeviceCapabilities
}

/** 数据来源标记：模拟矩阵，未经产品/设备侧确认 */
export const MATRIX_SOURCE = 'simulated' as const
export const MATRIX_CONFIRMED = false

const FULL: DeviceCapabilities = { leak: true, spo2: true, position: true, pressure: true }
const LITE: DeviceCapabilities = { leak: false, spo2: true, position: false, pressure: true }
const BASIC: DeviceCapabilities = { leak: false, spo2: false, position: false, pressure: false }

/** 现有模拟机型的最小能力集（SIM-100 为种子默认机型） */
export const SIMULATED_CAPABILITY_MATRIX: readonly CapabilityModel[] = [
  { model: 'SIM-100', label: '模拟全量机型', capabilities: FULL },
  { model: 'SIM-LITE', label: '模拟轻量机型（无漏气/体位）', capabilities: LITE },
  { model: 'SIM-BASIC', label: '模拟基础机型（仅时长与事件）', capabilities: BASIC },
]

/** 需要产品确认的假设，原样透出到接口与状态页 */
export const MATRIX_ASSUMPTIONS: readonly string[] = [
  'SIM-100 / SIM-LITE / SIM-BASIC 是模拟机型，不代表任何真实品牌与固件能力。',
  '能力为 false 时只写 unsupported，不显示 0、空曲线或推测值；真实机型接入需替换矩阵。',
  '漏气能力关闭时同时关闭 leakMedian / leakP95；血氧能力关闭时同时关闭 spo2Avg / spo2Min / hrAvg。',
  '压力能力关闭时同时关闭 pressureAvg / pressureP95；体位能力关闭时 position 写 unsupported。',
  '未知机型暂按全量能力处理，避免把真实已上报字段误判为不支持；需产品确认是否改为保守策略。',
]

/** 未知机型回退：全量能力 + 明确来源，避免静默丢失字段 */
export function capabilitiesForModel(model: string): DeviceCapabilities {
  const hit = SIMULATED_CAPABILITY_MATRIX.find((m) => m.model === model)
  return { ...(hit?.capabilities ?? FULL) }
}

export function isCapabilityKnown(model: string): boolean {
  return SIMULATED_CAPABILITY_MATRIX.some((m) => m.model === model)
}

/**
 * 按机型能力屏蔽不可上报字段。
 * 只把 false 的字段改为 unsupported，不覆盖已有值；SIM-100 全量机型保持原样。
 */
export function applyCapabilityMask(seg: TelemetrySegment, model = seg.model): TelemetrySegment {
  const cap = capabilitiesForModel(model)
  const out: TelemetrySegment = { ...seg, model }
  if (!cap.leak) {
    out.leakMedian = UNSUPPORTED
    out.leakP95 = UNSUPPORTED
  }
  if (!cap.spo2) {
    out.spo2Avg = UNSUPPORTED
    out.spo2Min = UNSUPPORTED
    // DATA-02：无血氧能力时原始样本一并清空，避免把「没测」误当成「测了 0 分钟」
    out.spo2Samples = undefined
    out.hrAvg = UNSUPPORTED
  }
  if (!cap.pressure) {
    out.pressureAvg = UNSUPPORTED
    out.pressureP95 = UNSUPPORTED
  }
  if (!cap.position) {
    out.position = UNSUPPORTED
  }
  return out
}

/** 状态页展示用：把能力矩阵摊平成「支持 / 不支持」 */
export function capabilityRows(): Array<{
  model: string
  label: string
  leak: boolean
  spo2: boolean
  position: boolean
  pressure: boolean
}> {
  return SIMULATED_CAPABILITY_MATRIX.map((m) => ({
    model: m.model,
    label: m.label,
    ...m.capabilities,
  }))
}
