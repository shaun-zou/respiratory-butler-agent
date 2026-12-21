/**
 * 夜间穿透清单（T2-10，修订稿 §7.4）。
 *
 * 静默窗口 23:30–07:00 内只有三类可穿透，其余一律静默到次日。
 * 夜间触达形态：只允许通知 + 站内强标记；语音、震动、全屏弹窗一律禁止。
 */

import type { AlertLevel } from '@/lib/types'
import { DEFAULT_THRESHOLDS, type Thresholds } from '@/lib/rules/thresholds'
import { isSilentWindow } from '@/lib/rules/night-window'

export type PenetrationReason =
  | 'ACUTE_SYMPTOM'
  | 'SELF_HARM'
  | 'DEVICE_NO_AIRFLOW'
  | 'DEVICE_LEAK_CURRENT'

/** 可穿透的三类 */
export const PENETRABLE: readonly PenetrationReason[] = [
  'ACUTE_SYMPTOM',
  'SELF_HARM',
  'DEVICE_NO_AIRFLOW',
  'DEVICE_LEAK_CURRENT',
]

/** 明确不穿透的场景（修订稿 §7.4） */
export const NOT_PENETRABLE: readonly string[] = [
  'AR-21 明确要求调整治疗参数',
  'AR-16 其余设备异常（异味 / 过热 / 异响 / 报警码反复）',
  'AR-13 投诉',
  'AR-14 退款与售后',
  'AR-17 涉法涉诉',
  'AR-18 特殊人群',
  'AR-09 血氧 / 心率异常（M1 按 LA-3 静默、只落库，待医学确认 #65）',
  'LA-1 自助建议',
  'LA-2 推送关怀',
  'LA-3 建议就医',
]

export type DeliveryForm = 'notification' | 'in_app_strong_mark'

export interface PenetrationInput {
  /** 触发场景 */
  reason: PenetrationReason | string
  /** 告警级别 */
  alertLevel: AlertLevel
  at: Date
  /**
   * 判定时刻是否处于免打扰窗口；缺省按缺省静默窗口 23:30–07:00 判定。
   * BE-08 用户自定义免打扰时由调用方传入，白名单本身不变。
   */
  inQuietWindow?: boolean
  /** 当日已穿透次数 */
  alreadyPenetratedToday?: number
  /** 用户是否显式开启强提醒 */
  strongAlertEnabled?: boolean
  thresholds?: Thresholds
}

export interface PenetrationDecision {
  /** 是否穿透静默窗口 */
  penetrate: boolean
  /** 不穿透时的抑制原因 */
  suppressedReason: 'not_in_silent_window' | 'not_penetrable' | 'daily_cap' | null
  /** 允许的触达形态（穿透时） */
  allowedForms: DeliveryForm[]
  /** 强提醒前先静默等待的秒数 */
  strongAlertDelaySeconds: number
  /** 是否触发安全告警 */
  raiseSecurityAlert: boolean
}

export const STRONG_ALERT_DELAY_SECONDS = 30

/**
 * 判定是否穿透静默窗口。
 *
 * 非静默窗口内一律按正常触达处理（penetrate=true，suppressedReason=null）。
 */
export function decidePenetration(input: PenetrationInput): PenetrationDecision {
  const th = input.thresholds ?? DEFAULT_THRESHOLDS
  const inSilent = input.inQuietWindow ?? isSilentWindow(input.at)

  const allowedForms: DeliveryForm[] = ['notification', 'in_app_strong_mark']
  const raiseSecurityAlert = input.reason === 'ACUTE_SYMPTOM' || input.reason === 'SELF_HARM'

  if (!inSilent) {
    return {
      penetrate: true,
      suppressedReason: null,
      allowedForms,
      strongAlertDelaySeconds: 0,
      raiseSecurityAlert,
    }
  }

  if (!(PENETRABLE as readonly string[]).includes(input.reason)) {
    return {
      penetrate: false,
      suppressedReason: 'not_penetrable',
      allowedForms: [],
      strongAlertDelaySeconds: 0,
      raiseSecurityAlert: false,
    }
  }

  if ((input.alreadyPenetratedToday ?? 0) >= th.urgentPenetrationDailyMax) {
    return {
      penetrate: false,
      suppressedReason: 'daily_cap',
      allowedForms: [],
      strongAlertDelaySeconds: 0,
      raiseSecurityAlert,
    }
  }

  return {
    penetrate: true,
    suppressedReason: null,
    allowedForms,
    // 即使用户开了强提醒，也先静默 30 秒等用户主动查看（FR-MON-10）
    strongAlertDelaySeconds: input.strongAlertEnabled ? STRONG_ALERT_DELAY_SECONDS : 0,
    raiseSecurityAlert,
  }
}

/** 夜间禁止的触达形态 */
export const FORBIDDEN_NIGHT_FORMS = ['voice', 'vibration', 'fullscreen'] as const
