/**
 * PG-07 开箱配对与自检的页面口径（FR-PREP-01/02，AA-1，AC-07）。
 *
 * 判定本身完全复用 guidePairing，不在此处新增任何分支；
 * 这里只补两件页面需要、而 AA-1 场景不知道的事：
 * - 设备是否已绑定（空态引导配对）；
 * - 自检结论里设备未上报的项（滤棉 / 水箱），按「不可用 ≠ 0」只标未上报，不编造状态。
 */

import {
  PAIRING_STEPS,
  guidePairing,
  type PairingAttempt,
  type PairingResult,
  type PairingStep,
  type SelfCheck,
} from '@/lib/scenarios/aa1-pairing'

export interface PairingDeviceInfo {
  model: string
  firmware: string
  /** 累计运行时长（小时），由遥测使用时长汇总；无数据为 null */
  runHours: number | null
}

export interface PairingViewInput {
  device: PairingDeviceInfo | null
  attempts: PairingAttempt[]
  selfCheck?: Partial<SelfCheck>
  offline?: boolean
  stuck?: boolean
}

export interface PairingDeviceFact {
  label: string
  value: string
}

export interface PairingView extends PairingResult {
  /** 账号下是否已有绑定设备 */
  bound: boolean
  steps: readonly PairingStep[]
  device: PairingDeviceInfo | null
  /** 自检结论中设备未上报、需目视确认的项 */
  deviceNotReported: string[]
  deviceFacts: PairingDeviceFact[]
}

/** 设备端未上报的自检项：只提示目视确认，不填「正常 / 异常」 */
export const DEVICE_NOT_REPORTED = ['滤棉状态', '水箱状态'] as const

export function buildPairingView(input: PairingViewInput): PairingView {
  const result = guidePairing({
    attempts: input.attempts,
    selfCheck: input.selfCheck,
    offline: input.offline,
    stuck: input.stuck,
  })

  const ready = result.stage === 'ready'
  const deviceFacts: PairingDeviceFact[] = input.device
    ? [
        { label: '设备型号', value: input.device.model },
        { label: '固件版本', value: input.device.firmware },
        {
          label: '运行时长',
          value: input.device.runHours === null ? '未上报' : `累计 ${input.device.runHours} 小时`,
        },
        { label: '滤棉 / 水箱', value: '设备未上报，请目视确认' },
      ]
    : []

  return {
    ...result,
    bound: input.device !== null,
    steps: PAIRING_STEPS,
    device: input.device,
    deviceNotReported: ready ? [...DEVICE_NOT_REPORTED] : [],
    deviceFacts,
  }
}
