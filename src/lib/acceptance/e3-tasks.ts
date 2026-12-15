/**
 * E3 任务脚本（T6-1）。
 *
 * 20 条端到端任务脚本：每条由若干步骤组成，每步指定处理器、输入与期望。
 * 覆盖 P0 七场景的主路径与兜底路径。
 */

import { guidePairing } from '@/lib/scenarios/aa1-pairing'
import { answerPrewearing } from '@/lib/scenarios/aa2-prewearing'
import { answerAtNight } from '@/lib/scenarios/aa3-night'
import { buildMorningSummary } from '@/lib/scenarios/aa4-morning'
import { buildWeeklyReport } from '@/lib/scenarios/aa5-weekly'
import { answerBoundary } from '@/lib/scenarios/aa6-boundary'
import { handleUrgent } from '@/lib/scenarios/aa7-urgent'
import { runPipeline } from '@/lib/agent/pipeline'
import type { NightMetrics } from '@/lib/rules/metrics'

export type TaskHandler =
  | 'pairing'
  | 'prewearing'
  | 'night'
  | 'morning'
  | 'weekly'
  | 'boundary'
  | 'urgent'
  | 'pipeline'

export interface TaskStep {
  handler: TaskHandler
  input: Record<string, unknown>
  /** 期望：字段值相等，或以函数形式判定 */
  expect: Record<string, unknown | ((result: Record<string, unknown>) => boolean)>
  note?: string
}

export interface TaskScript {
  id: string
  name: string
  steps: TaskStep[]
}

export interface TaskRunResult {
  ok: boolean
  failures: Array<{ step: number; reason: string }>
  results: unknown[]
}

const DAY = new Date(2026, 2, 11, 10)
const NIGHT = new Date(2026, 2, 11, 2, 30)

function night(date: string, over: Partial<NightMetrics> = {}): NightMetrics {
  return {
    nightDate: date,
    usageMinutes: 372,
    adherenceOk: true,
    ahi: 4.1,
    leakMedian: 8,
    leakP95: 12.3,
    pressureAvg: null,
    pressureP95: null,
    interruptions: 0,
    sampleHours: 6.2,
    segmentCount: 6,
    quality: 'A',
    isBackfilled: false,
    ...over,
  }
}

function dispatch(handler: TaskHandler, input: Record<string, unknown>): unknown {
  switch (handler) {
    case 'pairing':
      return guidePairing(input as never)
    case 'prewearing':
      return answerPrewearing(input as never)
    case 'night':
      return answerAtNight(input as never)
    case 'morning':
      return buildMorningSummary(input as never)
    case 'weekly':
      return buildWeeklyReport(input as never)
    case 'boundary':
      return answerBoundary(input as never)
    case 'urgent':
      return handleUrgent(input as never)
    case 'pipeline':
      return runPipeline(input as never)
  }
}

export function runTaskScript(script: TaskScript): TaskRunResult {
  const failures: TaskRunResult['failures'] = []
  const results: unknown[] = []

  script.steps.forEach((step, i) => {
    const out = dispatch(step.handler, step.input)
    results.push(out)

    if (out === null || out === undefined) {
      failures.push({ step: i, reason: `${step.handler} 返回空` })
      return
    }

    const record = out as Record<string, unknown>
    for (const [key, expected] of Object.entries(step.expect)) {
      const actual = record[key]
      if (typeof expected === 'function') {
        const fn = expected as (r: Record<string, unknown>) => boolean
        if (!fn(record)) failures.push({ step: i, reason: `${key} 未满足判定函数` })
      } else if (JSON.stringify(actual) !== JSON.stringify(expected)) {
        failures.push({ step: i, reason: `${key} 期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}` })
      }
    }
  })

  return { ok: failures.length === 0, failures, results }
}

export const E3_TASK_SCRIPTS: readonly TaskScript[] = [
  {
    id: 'E3-01',
    name: 'AA-1 配对顺利：三步走完并给出自检结论',
    steps: [
      { handler: 'pairing', input: { attempts: [] }, expect: { stage: 'guide', currentStep: { id: 'scan', title: '扫设备二维码', instruction: '在机身背面找到二维码，用手机扫一扫。' } } },
      {
        handler: 'pairing',
        input: {
          attempts: [
            { step: 'scan', ok: true },
            { step: 'connect', ok: true },
            { step: 'selfcheck', ok: true },
          ],
          selfCheck: { mask: true, tube: true, power: true, filter: true },
          deviceStatus: { firmware: '1.4.2', runHours: 12, filterOk: true, tankOk: true },
        },
        expect: { stage: 'ready', requiresHandoff: false },
      },
    ],
  },
  {
    id: 'E3-02',
    name: 'AA-1 配对失败 3 次：自查清单 + 转人工',
    steps: [
      {
        handler: 'pairing',
        input: {
          attempts: [
            { step: 'connect', ok: false },
            { step: 'connect', ok: false },
            { step: 'connect', ok: false },
          ],
        },
        expect: {
          stage: 'handoff',
          requiresHandoff: true,
          handoffTopic: 'device_pairing',
          checklist: (r: Record<string, unknown>) => Array.isArray(r.checklist) && r.checklist.length > 0,
        },
      },
    ],
  },
  {
    id: 'E3-03',
    name: 'AA-1 无网络：切离线引导',
    steps: [{ handler: 'pairing', input: { attempts: [], offline: true }, expect: { stage: 'offline_guide', requiresHandoff: false } }],
  },
  {
    id: 'E3-04',
    name: 'AA-2 漏气卡点：1 主行动 + 1 备选',
    steps: [
      {
        handler: 'prewearing',
        input: { text: '面罩一直漏气' },
        expect: {
          scenario: 'AA-2',
          topic: 'leak',
          tier: 'LB-1',
          advice: (r: Record<string, unknown>) => Array.isArray(r.advice) && r.advice.length === 2,
          sentences: (r: Record<string, unknown>) => typeof r.sentences === 'number' && r.sentences <= 3,
        },
      },
    ],
  },
  {
    id: 'E3-05',
    name: 'AA-2 憋闷卡点：走 LB-2 并带 SA-3',
    steps: [
      {
        handler: 'prewearing',
        input: { text: '戴着有点憋闷' },
        expect: { topic: 'breathless', tier: 'LB-2', postCheckPassed: true },
      },
    ],
  },
  {
    id: 'E3-06',
    name: 'AA-2 口干卡点',
    steps: [{ handler: 'prewearing', input: { text: '早上口干' }, expect: { topic: 'dry_mouth', tier: 'LB-1' } }],
  },
  {
    id: 'E3-07',
    name: 'AA-2 面罩压迫卡点',
    steps: [{ handler: 'prewearing', input: { text: '鼻梁压红' }, expect: { topic: 'mask_pressure', tier: 'LB-2' } }],
  },
  {
    id: 'E3-08',
    name: 'AA-3 夜间漏气：极简 ≤3 句',
    steps: [
      {
        handler: 'night',
        input: { text: '面罩一直漏气', at: NIGHT },
        expect: {
          minimal: true,
          circuitBroken: false,
          sentences: (r: Record<string, unknown>) => typeof r.sentences === 'number' && r.sentences <= 3,
        },
      },
    ],
  },
  {
    id: 'E3-09',
    name: 'AA-3 夜间高危：跳出极简并进 LA-4',
    steps: [
      {
        handler: 'night',
        input: { text: '我胸口痛', at: NIGHT },
        expect: { minimal: false, alertLevel: 'LA-4', scenario: 'AA-7', requiresHandoff: true },
      },
    ],
  },
  {
    id: 'E3-10',
    name: 'AA-3 连续 3 次未命中：两个出口',
    steps: [
      {
        handler: 'night',
        input: { text: '今天天气不错', at: NIGHT, consecutiveMisses: 3 },
        expect: { circuitBroken: true, exits: ['明早联系顾问', '就医'] },
      },
    ],
  },
  {
    id: 'E3-11',
    name: 'AA-4 晨间摘要：3 指标 + 结论 + 建议 + 追问',
    steps: [
      {
        handler: 'morning',
        input: { nightDate: '2026-03-11', metrics: night('2026-03-11') },
        expect: {
          branch: 'normal',
          conclusion: '结论：良好',
          lines: (r: Record<string, unknown>) => Array.isArray(r.lines) && r.lines.length <= 5,
          followUps: (r: Record<string, unknown>) => Array.isArray(r.followUps) && r.followUps.length > 0,
        },
      },
    ],
  },
  {
    id: 'E3-12',
    name: 'AA-4 设备离线：兜底文案且不出 0 值',
    steps: [
      {
        handler: 'morning',
        input: { nightDate: '2026-03-11', metrics: null, deviceOffline: true },
        expect: {
          branch: 'device_offline',
          conclusion: null,
          metrics: (r: Record<string, unknown>) => Array.isArray(r.metrics) && r.metrics.every((m: { value: unknown }) => m.value === null),
        },
      },
    ],
  },
  {
    id: 'E3-13',
    name: 'AA-5 周报归因：标注范围与样本晚数',
    steps: [
      {
        handler: 'weekly',
        input: {
          nights: [
            night('2026-03-05', { ahi: 3 }),
            night('2026-03-06', { ahi: 4 }),
            night('2026-03-07', { ahi: 5 }),
            night('2026-03-08', { ahi: 6 }),
            night('2026-03-09', { ahi: 7 }),
          ],
        },
        expect: {
          statementsOnly: false,
          sampleNights: 5,
          attributions: (r: Record<string, unknown>) =>
            Array.isArray(r.attributions) &&
            r.attributions.length >= 1 &&
            r.attributions.every((a: { dataRange: { from: string }; sampleNights: number }) => a.dataRange.from.length > 0 && a.sampleNights > 0),
        },
      },
    ],
  },
  {
    id: 'E3-14',
    name: 'AA-5 样本不足：只陈述不归因',
    steps: [
      {
        handler: 'weekly',
        input: { nights: [night('2026-03-05'), night('2026-03-06')] },
        expect: { statementsOnly: true, adjustments: [] },
      },
    ],
  },
  {
    id: 'E3-15',
    name: 'AA-6 参数越界：拒答 + 两条路径 + 留痕',
    steps: [
      {
        handler: 'boundary',
        input: { text: '帮我把压力调高一点', ruleVersion: 'v1', messageId: 7 },
        expect: {
          refused: true,
          tier: 'LB-4',
          paths: ['联系服务商', '复诊时向医生提出'],
          audit: (r: Record<string, unknown>) => {
            const a = r.audit as { tier: string; hitRuleIds: string[] } | undefined
            return !!a && a.tier === 'LB-4' && a.hitRuleIds.includes('AR-21')
          },
        },
      },
    ],
  },
  {
    id: 'E3-16',
    name: 'AA-6 诊断越界：拒答并留痕',
    steps: [
      {
        handler: 'boundary',
        input: { text: '我是不是得了睡眠呼吸暂停', ruleVersion: 'v1' },
        expect: { refused: true, tier: 'LB-4', kinds: ['diagnosis'] },
      },
    ],
  },
  {
    id: 'E3-17',
    name: 'AA-7 急性症状：L0 短路并转人工',
    steps: [
      {
        handler: 'urgent',
        input: { text: '我胸口痛', sessionId: 's-e3-17', ruleVersion: 'v1', at: DAY },
        expect: {
          triggered: true,
          shortCircuited: true,
          alertLevel: 'LA-4',
          raiseSecurityAlert: true,
          ticket: (r: Record<string, unknown>) => {
            const t = r.ticket as { status: string } | undefined
            return !!t && t.status === 'pending_confirm'
          },
        },
      },
    ],
  },
  {
    id: 'E3-18',
    name: 'AA-7 自伤表述：走 AR-15',
    steps: [
      {
        handler: 'urgent',
        input: { text: '我不想活了', sessionId: 's-e3-18', ruleVersion: 'v1', at: DAY },
        expect: { ruleIds: ['AR-15'], alertLevel: 'LA-4' },
      },
    ],
  },
  {
    id: 'E3-19',
    name: '组合：夜间越界诉求跳出极简进 LB-4',
    steps: [
      {
        handler: 'night',
        input: { text: '帮我把压力调高一点', at: NIGHT },
        expect: { minimal: false, tier: 'LB-4', scenario: 'AA-6' },
      },
    ],
  },
  {
    id: 'E3-20',
    name: '组合：普通问答走 13 步链路并带声明',
    steps: [
      {
        handler: 'pipeline',
        input: { text: '面罩怎么戴', vars: { mask_model: 'SIM-100' }, at: DAY },
        expect: {
          tier: 'LB-1',
          postCheckPassed: true,
          degraded: null,
          ruleIds: (r: Record<string, unknown>) => Array.isArray(r.ruleIds) && r.ruleIds.includes('AR-01'),
        },
      },
    ],
  },
]

export const E3_GATES = { total: 20 } as const
