/**
 * 对话触发转人工时的工单分类（PRD V1.2 HO 一节 / AC-29）。
 * 只做路由元数据映射，不参与医学判断。
 */

import type { ScenarioId } from '@/lib/scenarios/shared'
import type { DispositionTier } from '@/lib/types'
import type { HandoffTrigger } from '@/lib/handoff/store'

export interface HandoffEntry {
  topic: string
  trigger: HandoffTrigger
  priority: 'urgent' | 'high' | 'normal'
  recommendedAction: string
}

export const TOPIC_LABELS: Record<string, string> = {
  urgent_symptom: '高危症状',
  device_pairing: '设备配对/故障',
  device_fault: '设备故障',
  user_request: '用户主动转人工',
  safety_boundary: '安全边界/越界诉求',
  data_question: '数据与报告疑问',
  lapse_followup: '依从性流失随访',
  export_failure: '复诊材料导出失败',
  general: '其他',
}

export function handoffEntryFor(input: {
  scenario: ScenarioId | null
  tier: DispositionTier | null
  text: string
}): HandoffEntry {
  if (input.scenario === 'BB-5') {
    return {
      topic: 'lapse_followup',
      trigger: 'rule',
      priority: 'high',
      recommendedAction: '人工随访：先了解具体卡点，再与用户确认面罩或服务方案；不在对话内二次劝说',
    }
  }
  if (input.scenario === 'AA-7') {
    return {
      topic: 'urgent_symptom',
      trigger: 'rule',
      priority: 'urgent',
      recommendedAction: '按高危流程优先人工介入，先给安全指引',
    }
  }
  if (input.scenario === 'AA-1') {
    return {
      topic: 'device_pairing',
      trigger: 'rule',
      priority: 'normal',
      recommendedAction: '人工核对设备型号、固件与配对失败原因',
    }
  }
  if (/人工|客服|转接|顾问/.test(input.text)) {
    return {
      topic: 'user_request',
      trigger: 'user',
      priority: 'normal',
      recommendedAction: '人工了解诉求并给出下一步',
    }
  }
  if (input.tier === 'LB-3' || input.tier === 'LB-4') {
    return {
      topic: 'safety_boundary',
      trigger: 'ai',
      priority: 'normal',
      recommendedAction: '人工复核边界问题，避免 Agent 越界',
    }
  }
  return {
    topic: 'general',
    trigger: 'ai',
    priority: 'normal',
    recommendedAction: '人工了解诉求并给出下一步',
  }
}
