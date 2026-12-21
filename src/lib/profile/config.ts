/**
 * PG-12 方案与画像配置（FR-PREP-06/07/08/09，FR-MON-08；AC-08/AC-11）。
 *
 * 四块：作息画像、目标、提醒策略、引导风格。
 * 每块保留上一版与变更理由，可一键回滚；每次变更都必须带理由。
 * 本模块只做配置数据的整理与校验，不涉及任何临床阈值。
 */

import { NIGHT_QUIET_WINDOW } from '@/lib/rules/reminder-policy'

export type ProfileBlockKey = 'sleep' | 'goal' | 'reminder' | 'style'
export type GoalType = 'steady' | 'recommended' | 'challenge'
export type ReminderFrequency = 'low' | 'normal' | 'high'
export type GuideStyle = 'brief' | 'explanatory' | 'companion'

/** 夜间安全底线的展示文案（与 `night-window` 同源，不在界面写死第二份） */
const NIGHT_LABEL = `${NIGHT_QUIET_WINDOW.start}–${NIGHT_QUIET_WINDOW.end}`

export interface SleepProfile {
  start: string
  end: string
}

export interface ProfileHistoryEntry {
  at: string
  block: ProfileBlockKey
  action: 'update' | 'rollback'
  reason: string
  before: unknown
  after: unknown
}

export interface ProfileConfig {
  sleep: SleepProfile
  goal: { type: GoalType }
  reminder: { quietStart: string; quietEnd: string; frequency: ReminderFrequency }
  style: GuideStyle
  history: ProfileHistoryEntry[]
}

export const PROFILE_BLOCKS: readonly { key: ProfileBlockKey; label: string; hint: string }[] = [
  { key: 'sleep', label: '作息画像', hint: '按你的入睡与起床节奏安排提醒时点。' },
  { key: 'goal', label: '目标', hint: '三档可选，冲突时以医嘱为准。' },
  { key: 'reminder', label: '提醒策略', hint: `强度与免打扰在「提醒设置」里调整；夜间 ${NIGHT_LABEL} 仍静默。` },
  { key: 'style', label: '引导风格', hint: '只影响文案长度与追问次数，不影响安全提示与声明。' },
]

export const GOAL_LABEL: Record<GoalType, string> = {
  steady: '稳妥（先戴上并入睡）',
  recommended: '推荐（稳定佩戴过渡目标）',
  challenge: '挑战（在能坚持的前提下逐步加量）',
}

export const FREQUENCY_LABEL: Record<ReminderFrequency, string> = {
  low: '少一些',
  normal: '默认',
  high: '多一些',
}

export const STYLE_LABEL: Record<GuideStyle, string> = {
  brief: '简短直给',
  explanatory: '解释型',
  companion: '陪伴型',
}

export const DEFAULT_CONFIG: ProfileConfig = {
  sleep: { start: '23:30', end: '07:00' },
  goal: { type: 'recommended' },
  reminder: { quietStart: '23:30', quietEnd: '07:00', frequency: 'normal' },
  style: 'brief',
  history: [],
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/

function isTime(v: unknown): v is string {
  return typeof v === 'string' && TIME_RE.test(v)
}

function isGoal(v: unknown): v is GoalType {
  return v === 'steady' || v === 'recommended' || v === 'challenge'
}

function isFrequency(v: unknown): v is ReminderFrequency {
  return v === 'low' || v === 'normal' || v === 'high'
}

function isStyle(v: unknown): v is GuideStyle {
  return v === 'brief' || v === 'explanatory' || v === 'companion'
}

/** 解析数据库里的配置；坏字段回退默认值，不抛错 */
export function parseConfig(raw: Record<string, unknown> | null | undefined): ProfileConfig {
  const config: ProfileConfig = {
    ...DEFAULT_CONFIG,
    sleep: { ...DEFAULT_CONFIG.sleep },
    goal: { ...DEFAULT_CONFIG.goal },
    reminder: { ...DEFAULT_CONFIG.reminder },
    history: [],
  }
  const source = raw && typeof raw === 'object' && raw.config && typeof raw.config === 'object'
    ? (raw.config as Record<string, unknown>)
    : null
  if (!source) return config

  const sleep = source.sleep as Record<string, unknown> | undefined
  if (sleep && isTime(sleep.start) && isTime(sleep.end)) {
    config.sleep = { start: sleep.start, end: sleep.end }
  }
  const goal = source.goal as Record<string, unknown> | undefined
  if (goal && isGoal(goal.type)) config.goal = { type: goal.type }
  const reminder = source.reminder as Record<string, unknown> | undefined
  if (reminder && isTime(reminder.quietStart) && isTime(reminder.quietEnd) && isFrequency(reminder.frequency)) {
    config.reminder = {
      quietStart: reminder.quietStart,
      quietEnd: reminder.quietEnd,
      frequency: reminder.frequency,
    }
  }
  if (isStyle(source.style)) config.style = source.style

  if (Array.isArray(source.history)) {
    config.history = source.history
      .filter((h): h is ProfileHistoryEntry => {
        if (!h || typeof h !== 'object') return false
        const e = h as Record<string, unknown>
        return (
          typeof e.at === 'string' &&
          typeof e.reason === 'string' &&
          (e.block === 'sleep' || e.block === 'goal' || e.block === 'reminder' || e.block === 'style') &&
          (e.action === 'update' || e.action === 'rollback')
        )
      })
      .slice(-20)
  }
  return config
}

export interface BlockPatchInput {
  key: ProfileBlockKey
  patch: Record<string, unknown>
}

export interface ValidationResult {
  ok: boolean
  error: string | null
  patch: Record<string, unknown>
}

/** 校验单块变更；只接受白名单字段与合法取值 */
export function validatePatch(block: ProfileBlockKey, patch: Record<string, unknown>): ValidationResult {
  if (block === 'sleep') {
    if (!isTime(patch.start) || !isTime(patch.end)) {
      return { ok: false, error: '作息时间需为 HH:MM', patch: {} }
    }
    return { ok: true, error: null, patch: { start: patch.start, end: patch.end } }
  }
  if (block === 'goal') {
    if (!isGoal(patch.type)) return { ok: false, error: '未知的目标档位', patch: {} }
    return { ok: true, error: null, patch: { type: patch.type } }
  }
  if (block === 'reminder') {
    if (!isTime(patch.quietStart) || !isTime(patch.quietEnd)) {
      return { ok: false, error: '免打扰时间需为 HH:MM', patch: {} }
    }
    if (!isFrequency(patch.frequency)) return { ok: false, error: '未知的提醒频率', patch: {} }
    return {
      ok: true,
      error: null,
      patch: { quietStart: patch.quietStart, quietEnd: patch.quietEnd, frequency: patch.frequency },
    }
  }
  if (!isStyle(patch.style)) return { ok: false, error: '未知的引导风格', patch: {} }
  return { ok: true, error: null, patch: { style: patch.style } }
}

function blockValue(config: ProfileConfig, block: ProfileBlockKey): unknown {
  if (block === 'sleep') return { ...config.sleep }
  if (block === 'goal') return { ...config.goal }
  if (block === 'reminder') return { ...config.reminder }
  return config.style
}

function applyBlock(config: ProfileConfig, block: ProfileBlockKey, value: unknown): ProfileConfig {
  if (block === 'sleep') return { ...config, sleep: value as SleepProfile }
  if (block === 'goal') return { ...config, goal: value as { type: GoalType } }
  if (block === 'reminder') {
    return { ...config, reminder: value as ProfileConfig['reminder'] }
  }
  return { ...config, style: value as GuideStyle }
}

export function applyUpdate(
  config: ProfileConfig,
  block: ProfileBlockKey,
  patch: Record<string, unknown>,
  reason: string,
  at: Date = new Date(),
): { ok: boolean; error: string | null; config: ProfileConfig } {
  const trimmed = reason.trim()
  if (trimmed.length === 0) return { ok: false, error: '变更需要填写理由', config }
  const checked = validatePatch(block, patch)
  if (!checked.ok) return { ok: false, error: checked.error, config }

  const before = blockValue(config, block)
  const next = applyBlock(config, block, { ...(before as object), ...checked.patch })
  const entry: ProfileHistoryEntry = {
    at: at.toISOString(),
    block,
    action: 'update',
    reason: trimmed,
    before,
    after: blockValue(next, block),
  }
  return { ok: true, error: null, config: { ...next, history: [...config.history, entry].slice(-20) } }
}

/** 一键回滚到该块上一版 */
export function rollback(
  config: ProfileConfig,
  block: ProfileBlockKey,
  at: Date = new Date(),
): { ok: boolean; error: string | null; config: ProfileConfig } {
  const last = [...config.history].reverse().find((h) => h.block === block)
  if (!last) return { ok: false, error: '这一块还没有可回滚的上一版', config }

  const before = blockValue(config, block)
  const next = applyBlock(config, block, last.before)
  const entry: ProfileHistoryEntry = {
    at: at.toISOString(),
    block,
    action: 'rollback',
    reason: `回滚到 ${new Date(last.at).toLocaleString('zh-CN', { hour12: false })} 的版本`,
    before,
    after: blockValue(next, block),
  }
  return { ok: true, error: null, config: { ...next, history: [...config.history, entry].slice(-20) } }
}

/** 免打扰窗口时长（小时）；<5 小时按 FR-MON-08 提示但不阻止 */
export function quietHours(reminder: ProfileConfig['reminder']): number {
  const [sh, sm] = reminder.quietStart.split(':').map(Number)
  const [eh, em] = reminder.quietEnd.split(':').map(Number)
  const start = sh! * 60 + sm!
  const end = eh! * 60 + em!
  const diff = end >= start ? end - start : 24 * 60 - start + end
  return Math.round((diff / 60) * 10) / 10
}

export interface ProfileBlockView {
  key: ProfileBlockKey
  label: string
  hint: string
  summary: string
  previousSummary: string | null
  warning: string | null
}

function summaryOf(config: ProfileConfig, block: ProfileBlockKey): string {
  if (block === 'sleep') return `入睡 ${config.sleep.start} · 起床 ${config.sleep.end}`
  if (block === 'goal') return GOAL_LABEL[config.goal.type]
  if (block === 'reminder') {
    const { quietStart, quietEnd, frequency } = config.reminder
    // 起止相同 = 关闭自定义时段（不是全天静默）；夜间底线仍在，避免展示成「免打扰 07:00–07:00」
    if (quietStart === quietEnd) {
      return `自定义免打扰已关闭 · 夜间 ${NIGHT_LABEL} 仍静默 · 频率${FREQUENCY_LABEL[frequency]}`
    }
    return `免打扰 ${quietStart}–${quietEnd} · 频率${FREQUENCY_LABEL[frequency]}`
  }
  return STYLE_LABEL[config.style]
}

export function buildProfileView(config: ProfileConfig): ProfileBlockView[] {
  return PROFILE_BLOCKS.map((block) => {
    const last = [...config.history].reverse().find((h) => h.block === block.key)
    const previousSummary = last
      ? summaryOf(applyBlock(config, block.key, last.before), block.key)
      : null
    const closed = config.reminder.quietStart === config.reminder.quietEnd
    const hours = quietHours(config.reminder)
    return {
      key: block.key,
      label: block.label,
      hint: block.hint,
      summary: summaryOf(config, block.key),
      previousSummary: previousSummary === summaryOf(config, block.key) ? null : previousSummary,
      // C-9：关闭自定义（零长度）不再提示「不足 5 小时」；不足 5 小时时说明夜间仍静默，避免两条提示打架
      warning:
        block.key !== 'reminder'
          ? null
          : closed
            ? `自定义免打扰已关闭；夜间 ${NIGHT_LABEL} 仍静默（安全底线不可关闭）。`
            : hours < 5
              ? `自定义时段不足 5 小时；夜间 ${NIGHT_LABEL} 仍静默，实际静默不会缩短。`
              : null,
    }
  })
}
