import { describe, expect, it } from 'vitest'
import {
  DEFAULT_CONFIG,
  applyUpdate,
  buildProfileView,
  parseConfig,
  quietHours,
  rollback,
} from '@/lib/profile/config'

describe('PG-12 · 方案与画像配置（FR-PREP-06~09；AC-08/AC-11）', () => {
  it('默认四块配置齐全', () => {
    const blocks = buildProfileView(parseConfig(null))
    expect(blocks.map((b) => b.key)).toEqual(['sleep', 'goal', 'reminder', 'style'])
    expect(blocks.every((b) => b.summary.length > 0)).toBe(true)
  })

  it('变更必须填写理由，否则拒绝', () => {
    const result = applyUpdate(DEFAULT_CONFIG, 'goal', { type: 'steady' }, '  ')
    expect(result.ok).toBe(false)
    expect(result.error).toContain('理由')
  })

  it('保存后保留上一版与理由，可一键回滚', () => {
    const updated = applyUpdate(DEFAULT_CONFIG, 'goal', { type: 'steady' }, '想先稳定入睡', new Date('2026-03-10T10:00:00Z'))
    expect(updated.ok).toBe(true)
    const view = buildProfileView(updated.config)
    const goal = view.find((b) => b.key === 'goal')!
    expect(goal.summary).toContain('稳妥')
    expect(goal.previousSummary).toContain('推荐')

    const back = rollback(updated.config, 'goal', new Date('2026-03-10T11:00:00Z'))
    expect(back.ok).toBe(true)
    expect(back.config.goal.type).toBe('recommended')
    expect(back.config.history[back.config.history.length - 1]!.action).toBe('rollback')
  })

  it('没有上一版时回滚给出明确提示', () => {
    const result = rollback(DEFAULT_CONFIG, 'style')
    expect(result.ok).toBe(false)
    expect(result.error).toContain('还没有')
  })

  it('免打扰不足 5 小时给出告警但仍生效（FR-MON-08）', () => {
    const updated = applyUpdate(
      DEFAULT_CONFIG,
      'reminder',
      { quietStart: '23:00', quietEnd: '02:00', frequency: 'low' },
      '夜班',
    )
    expect(updated.ok).toBe(true)
    const reminder = buildProfileView(updated.config).find((b) => b.key === 'reminder')!
    expect(reminder.warning).toContain('不足 5 小时')
    // C-9：不足 5 小时的自定义不会缩短夜间底线，提示必须说明这一点，不能再说「可能打扰睡眠」
    expect(reminder.warning).toContain('23:30–07:00')
    expect(reminder.warning).not.toContain('可能打扰睡眠')
    expect(quietHours(updated.config.reminder)).toBe(3)
  })

  it('关闭自定义（07:00–07:00）不再按「不足 5 小时」告警，且说明夜间仍静默（C-9）', () => {
    const updated = applyUpdate(
      DEFAULT_CONFIG,
      'reminder',
      { quietStart: '07:00', quietEnd: '07:00', frequency: 'normal' },
      '先关掉自定义',
    )
    expect(updated.ok).toBe(true)
    const reminder = buildProfileView(updated.config).find((b) => b.key === 'reminder')!
    expect(reminder.summary).toContain('自定义免打扰已关闭')
    expect(reminder.summary).toContain('23:30–07:00')
    expect(reminder.warning).not.toContain('不足 5 小时')
    expect(reminder.warning).toContain('23:30–07:00')
    expect(reminder.warning).toContain('不可关闭')
  })

  it('非法取值与坏数据回退默认', () => {
    const bad = applyUpdate(DEFAULT_CONFIG, 'sleep', { start: '25:99', end: '07:00' }, 'x')
    expect(bad.ok).toBe(false)
    expect(parseConfig({ config: { style: 'unknown', goal: { type: 'bad' } } }).style).toBe('brief')
  })
})
