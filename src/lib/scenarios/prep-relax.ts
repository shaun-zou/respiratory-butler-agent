/**
 * FR-PREP-12 睡前放松与呼吸练习（M1 文字版，CF-08 裁决）。
 *
 * M1 只交付 3 步文字版腹式呼吸引导，界面标注「音频版即将上线」；
 * M2 才补 3 分钟音频与「戴上面罩练呼吸」模式。
 * 硬约束：练习结束只给一句温和收口，不施加完成压力，不追问效果；
 * 音频加载失败时退化为同一套文字步骤。
 */

import type { ScenarioContext, ScenarioResult } from '@/lib/scenarios/shared'
import { finalizeScenario } from '@/lib/scenarios/shared'

export const RELAX_AUDIO_NOTICE = '音频版即将上线'
export const RELAX_INTRO = '睡不着时可以先试试这段 3 步腹式呼吸。'
export const RELAX_STEPS = [
  '一只手放在腹部，用鼻子慢慢吸气 4 秒，感觉肚子鼓起来。',
  '嘴唇微张，像吹蜡烛一样慢慢呼气 6 秒。',
  '重复 5 轮，觉得舒服就停下。',
] as const
export const RELAX_CLOSING = '做到这里就可以了，今晚按你舒服的节奏来。'

const RELAX_TERMS = [
  '睡不着',
  '入睡难',
  '躺下就',
  '睡前紧张',
  '放松练习',
  '呼吸练习',
  '静不下心',
  '越躺越清醒',
  // AR-03 的出口按钮：点进来应直接进入睡前放松，而不是再次澄清
  '今晚能做的动作',
]

const PERSISTENT_EMOTION_RE = /情绪低落|持续焦虑|抑郁|提不起劲/

export function classifyRelax(text: string): boolean {
  const lower = text.toLowerCase()
  return RELAX_TERMS.some((t) => lower.includes(t))
}

/** 持续情绪低落不开展治疗性对话，只给自我调节建议并引导专业渠道 */
export function needsProfessionalChannel(text: string): boolean {
  return PERSISTENT_EMOTION_RE.test(text)
}

export interface RelaxAnswer extends ScenarioResult {
  steps: string[]
  audioNotice: string
  /** M1 无音频；音频加载失败时同样退化为文字步骤 */
  audioAvailable: false
  delivery: 'text'
}

export interface RelaxInput extends ScenarioContext {
  text: string
  /** 音频加载失败：退化文字步骤（与 M1 文本一致） */
  audioFailed?: boolean
}

export function answerRelax(input: RelaxInput): RelaxAnswer {
  const professional = needsProfessionalChannel(input.text)
  const body = [
    `${RELAX_INTRO}（${RELAX_AUDIO_NOTICE}）`,
    ...RELAX_STEPS.map((s, i) => `${i + 1}) ${s}`),
    RELAX_CLOSING,
    professional ? '如果这种状态持续，可以联系心理援助热线或到专业机构聊聊。' : '',
  ]
    .filter((s) => s.length > 0)
    .join('\n')

  const result = finalizeScenario({
    scenario: 'PREP-12',
    conclusion: RELAX_INTRO,
    advice: [],
    exits: professional ? ['专业渠道', '转人工'] : [],
    ruleIds: ['AR-06'],
    body,
  })

  return {
    ...result,
    steps: [...RELAX_STEPS],
    audioNotice: RELAX_AUDIO_NOTICE,
    audioAvailable: false,
    delivery: 'text',
  }
}
