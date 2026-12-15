/**
 * AA-1 开箱配对与就绪引导（FR-PREP-01/02，AC-07）。
 *
 * 配对三步引导 + 设备自检结论 + 「卡住了」转人工；失败兜底与离线引导同批。
 * 硬约束：步骤不超过 3 步；配对失败 3 次必须给自查清单并转人工（AC-07）。
 */

import { finalizeScenario, type ScenarioResult } from '@/lib/scenarios/shared'

export type PairingStepId = 'scan' | 'connect' | 'selfcheck'

export interface PairingStep {
  id: PairingStepId
  title: string
  instruction: string
}

/** 配对三步：不多不少 */
export const PAIRING_STEPS: readonly PairingStep[] = [
  { id: 'scan', title: '扫设备二维码', instruction: '在机身背面找到二维码，用手机扫一扫。' },
  { id: 'connect', title: '连接设备', instruction: '打开手机蓝牙并靠近设备，等指示灯由闪烁变成常亮。' },
  { id: 'selfcheck', title: '设备自检', instruction: '开机等半分钟，看屏幕是否显示就绪，面罩和管路是否接好。' },
]

/** 配对失败达到该次数即转人工 */
export const PAIRING_FAIL_LIMIT = 3

export interface PairingAttempt {
  step: PairingStepId
  ok: boolean
}

export interface SelfCheck {
  mask: boolean
  tube: boolean
  power: boolean
  filter: boolean
}

export interface DeviceStatus {
  firmware: string
  /** 累计运行时长（小时）；不可用时为 null */
  runHours: number | null
  filterOk: boolean
  tankOk: boolean
}

export interface PairingInput {
  /** 已尝试的步骤，按时间顺序 */
  attempts: PairingAttempt[]
  selfCheck?: Partial<SelfCheck>
  /** 设备状态结论所需字段 */
  deviceStatus?: DeviceStatus
  /** 无网络：切离线引导模式 */
  offline?: boolean
  /** 用户主动说「卡住了」 */
  stuck?: boolean
}

export type PairingStage =
  | 'guide'
  | 'self_check'
  | 'troubleshoot'
  | 'offline_guide'
  | 'handoff'
  | 'ready'

export interface PairingResult extends ScenarioResult {
  stage: PairingStage
  currentStep: PairingStep | null
  failures: number
  /** 自查清单（逐条可勾选） */
  checklist: string[]
  /** 设备自检结论（仅自检通过后给出） */
  selfCheckConclusion: string | null
  /** 转人工时携带的议题 */
  handoffTopic: string | null
}

export const PAIRING_TOPIC = 'device_pairing'

const TROUBLESHOOT: Record<PairingStepId, readonly string[]> = {
  scan: ['把机身背面的二维码擦干净，换个光线再扫一次', '确认扫的是设备上的码，不是包装盒上的码'],
  connect: ['打开手机蓝牙并靠近设备一米以内', '确认这台设备没有被家人的手机绑定'],
  selfcheck: ['重新接好面罩和管路，开机听有没有漏气声', '确认滤棉已装好、水箱里有水'],
}

const OFFLINE_CHECKLIST: readonly string[] = [
  '先完成上电，这一步不依赖网络',
  '把面罩和管路接好，屏幕出现就绪即可',
  '联网后再回来同步配对信息',
]

const SELF_CHECK_LABELS: Record<keyof SelfCheck, string> = {
  mask: '面罩已接好',
  tube: '管路已接好',
  power: '设备已通电',
  filter: '滤棉已装好',
}

function remainingSelfCheck(selfCheck: SelfCheck): string[] {
  return (Object.keys(SELF_CHECK_LABELS) as (keyof SelfCheck)[])
    .filter((k) => !selfCheck[k])
    .map((k) => SELF_CHECK_LABELS[k])
}

function deviceConclusion(status: DeviceStatus | undefined): string {
  if (!status) return '设备自检通过，今晚可以开始使用。'
  const run = status.runHours === null ? '运行时长未上报' : `累计运行 ${status.runHours} 小时`
  const filter = status.filterOk ? '滤棉正常' : '滤棉建议更换'
  const tank = status.tankOk ? '水箱正常' : '水箱需加水'
  return `设备自检通过：固件 ${status.firmware}，${run}，${filter}，${tank}。`
}

/**
 * 配对引导。
 *
 * 判定顺序：用户喊卡住或失败达上限 → 转人工；离线 → 离线引导；
 * 有失败 → 该步自查；步骤未走完 → 引导；自检未齐 → 自查清单；全部通过 → 就绪。
 */
export function guidePairing(input: PairingInput): PairingResult {
  const failures = input.attempts.filter((a) => !a.ok).length
  const doneSteps = new Set(input.attempts.filter((a) => a.ok).map((a) => a.step))
  const currentStep = PAIRING_STEPS.find((s) => !doneSteps.has(s.id)) ?? null
  const selfCheck: SelfCheck = { mask: false, tube: false, power: false, filter: false, ...input.selfCheck }
  const lastFailed = [...input.attempts].reverse().find((a) => !a.ok)

  const handoff = input.stuck === true || failures >= PAIRING_FAIL_LIMIT
  if (handoff) {
    const step = lastFailed ? PAIRING_STEPS.find((s) => s.id === lastFailed.step) : null
    const checklist = step ? [...TROUBLESHOOT[step.id]] : [...OFFLINE_CHECKLIST]
    const conclusion = '配对这一步我没能带你走通，接下来交给人工。'
    const advice = ['先按自查清单逐条确认一遍。', '配对记录我已经整理好，人工接入后不用你重述。']
    return {
      ...finalizeScenario({
        scenario: 'AA-1',
        conclusion,
        advice,
        exits: ['转人工', '先自己再试一次'],
        // 配对反复失败按疑似设备故障处理：需人工介入（AR-16）
        ruleIds: ['AR-01', 'AR-16'],
        requiresHandoff: true,
      }),
      stage: 'handoff',
      currentStep,
      failures,
      checklist,
      selfCheckConclusion: null,
      handoffTopic: PAIRING_TOPIC,
    }
  }

  if (input.offline === true) {
    const conclusion = '当前没有网络，先按离线引导把设备接好。'
    return {
      ...finalizeScenario({
        scenario: 'AA-1',
        conclusion,
        advice: [...OFFLINE_CHECKLIST],
        exits: ['联网后再来', '转人工'],
        ruleIds: ['AR-01'],
      }),
      stage: 'offline_guide',
      currentStep,
      failures,
      checklist: [...OFFLINE_CHECKLIST],
      selfCheckConclusion: null,
      handoffTopic: null,
    }
  }

  if (lastFailed) {
    const step = PAIRING_STEPS.find((s) => s.id === lastFailed.step)!
    const items = [...TROUBLESHOOT[step.id]]
    const conclusion = `卡在「${step.title}」这一步。`
    return {
      ...finalizeScenario({
        scenario: 'AA-1',
        conclusion,
        advice: items,
        exits: ['再试一次', '转人工'],
        ruleIds: ['AR-01'],
      }),
      stage: 'troubleshoot',
      currentStep,
      failures,
      checklist: items,
      selfCheckConclusion: null,
      handoffTopic: null,
    }
  }

  if (currentStep === null) {
    const missing = remainingSelfCheck(selfCheck)
    if (missing.length > 0) {
      const conclusion = '配对已完成，还差几项自检。'
      return {
        ...finalizeScenario({
          scenario: 'AA-1',
          conclusion,
          advice: missing.map((m) => `确认${m}。`),
          exits: ['都确认好了', '转人工'],
          ruleIds: ['AR-01'],
        }),
        stage: 'self_check',
        currentStep: null,
        failures,
        checklist: missing,
        selfCheckConclusion: null,
        handoffTopic: null,
      }
    }

    const conclusion = deviceConclusion(input.deviceStatus)
    return {
      ...finalizeScenario({
        scenario: 'AA-1',
        conclusion,
        advice: ['今晚先把面罩戴好，明早我给你第一份摘要。'],
        exits: ['去戴面罩', '看看今晚要做什么'],
        ruleIds: ['AR-01'],
      }),
      stage: 'ready',
      currentStep: null,
      failures,
      checklist: [],
      selfCheckConclusion: conclusion,
      handoffTopic: null,
    }
  }

  const conclusion = `下一步：${currentStep.title}。`
  return {
    ...finalizeScenario({
      scenario: 'AA-1',
      conclusion,
      advice: [currentStep.instruction, '卡住了随时说，我帮你转人工。'],
      exits: ['做完了', '卡住了'],
      ruleIds: ['AR-01'],
    }),
    stage: 'guide',
    currentStep,
    failures,
    checklist: [],
    selfCheckConclusion: null,
    handoffTopic: null,
  }
}
