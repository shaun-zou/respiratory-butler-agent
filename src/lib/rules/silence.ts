/**
 * 数据缺失即沉默（T2-7，FR-MON-11，AC-12）。
 *
 * 断网 / 字段缺失 / C 级数据：不出结论、不参与依从性统计，但必须给原因文案与下一步动作。
 * 沉默不等于「出错」——不能只显示「出错了」。
 */

import type { DataQuality } from '@/lib/types'

export type SilenceCategory = 'connection' | 'wearing' | 'quality'

export interface SilenceInput {
  quality: DataQuality
  /** 该夜是否有段上报 */
  hasSegments: boolean
  /** 近 24 小时无上报 */
  noReport24h?: boolean
  /** 上报中断 > 30 分钟 */
  gapOver30min?: boolean
  /** 字段缺失或时间戳异常 */
  fieldMissing?: boolean
  timestampAnomaly?: boolean
  /** 设备是否离线 */
  deviceOffline?: boolean
}

export interface SilenceResult {
  silent: boolean
  category: SilenceCategory | null
  reason: string
  /** 面向用户的原因文案 */
  text: string
  /** 下一步动作 */
  actions: string[]
}

const CONNECTION_TEXT = '昨夜数据没有传上来，多半是设备或网络的问题。'
const WEARING_TEXT = '昨夜没有检测到佩戴记录。'
const QUALITY_TEXT = '昨夜数据不完整，我不出结论。'

const CONNECTION_ACTIONS = ['查电源与管路', '查蓝牙或网络', '重新同步一次']
const WEARING_ACTIONS = ['确认面罩是否戴好', '确认设备是否开机', '看看设备屏幕有没有提示']
const QUALITY_ACTIONS = ['核对设备时间是否准确', '确认面罩是否贴合', '联系服务商检查设备']

export function assessSilence(input: SilenceInput): SilenceResult {
  // 连接类：设备离线 / 24 小时无上报
  if (input.deviceOffline || input.noReport24h) {
    return {
      silent: true,
      category: 'connection',
      reason: 'DEVICE_OFFLINE_OR_NO_REPORT',
      text: CONNECTION_TEXT,
      actions: CONNECTION_ACTIONS,
    }
  }

  // 佩戴类：有上报但没有任何段（未使用）
  if (!input.hasSegments) {
    return {
      silent: true,
      category: 'wearing',
      reason: 'NO_USAGE',
      text: WEARING_TEXT,
      actions: WEARING_ACTIONS,
    }
  }

  // 质量类：C/D 级、字段缺失、时间戳异常、上报中断
  if (
    input.quality === 'C' ||
    input.quality === 'D' ||
    input.fieldMissing ||
    input.timestampAnomaly ||
    input.gapOver30min
  ) {
    return {
      silent: true,
      category: 'quality',
      reason: 'DATA_QUALITY_INSUFFICIENT',
      text: QUALITY_TEXT,
      actions: QUALITY_ACTIONS,
    }
  }

  return { silent: false, category: null, reason: '', text: '', actions: [] }
}

/** 沉默时是否仍参与依从性统计（AC-12：不参与） */
export function countsTowardAdherence(input: SilenceInput): boolean {
  return !assessSilence(input).silent
}
