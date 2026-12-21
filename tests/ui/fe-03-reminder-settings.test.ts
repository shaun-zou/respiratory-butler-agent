/**
 * M2-3 FE-03 提醒设置页（PRD FR-MON-08/09、§7.4；AC-20a 主，AC-18 仅部分证据）。
 *
 * 验收编号追溯见 docs/m2/fe-03-ac-trace.md：本用例覆盖
 * - 夜间 23:30–07:00 安全底线显式展示，关闭自定义不被说成「关闭所有静默」；
 * - C-9：关闭自定义（07:00–07:00）不出现「不足 5 小时」，自定义不足 5 小时时两条说明不打架；
 * - C-3：如实说明无法表达全天静默；
 * - 缺失一律「暂无数据」，不写 0；
 * - 一键回默认与保存入口、强度三档切换的语义（保存后即时生效）。
 *
 * 不覆盖：接口判定、阈值数值、推送通道（均属 BE-08 / RE-03，不在本页改写）。
 */

import { createElement } from 'react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ReminderSettingsPanel, type ReminderSettingsPanelProps } from '@/components/ReminderSettingsPanel'
import { checkA11y } from '@/lib/acceptance/a11y'
import {
  ALL_DAY_QUIET_NOTE,
  NIGHT_BASELINE_TITLE,
  draftFromQuota,
  reviewQuietDraft,
  type ReminderDraft,
  type ReminderQuotaView,
} from '@/lib/profile/reminder-settings'
import { INTENSITY_TIERS, NIGHT_QUIET_WINDOW, type ReminderIntensity } from '@/lib/rules/reminder-policy'

function src(path: string): string {
  return readFileSync(join(process.cwd(), path), 'utf8')
}

function tier(key: ReminderIntensity) {
  const t = INTENSITY_TIERS[key]
  return {
    intensity: t.intensity,
    label: t.label,
    minLevel: t.minLevel,
    cap: t.cap,
    channels: [...t.channels],
    nightChannels: [...t.nightChannels],
  }
}

const NIGHT_LABEL = `${NIGHT_QUIET_WINDOW.start}–${NIGHT_QUIET_WINDOW.end}`

function quota(over: Partial<ReminderQuotaView> = {}): ReminderQuotaView {
  return {
    at: '2026-12-21T09:00:00.000Z',
    policy: {
      intensity: 'normal',
      source: 'profile',
      dailyCap: 2,
      urgentDailyCap: 1,
      minLevel: 'LA-2',
      channels: ['in_app', 'push'],
      quietWindow: { start: '23:30', end: '07:00' },
      quietEnabled: true,
      quietSource: 'profile',
      nightWindow: { ...NIGHT_QUIET_WINDOW },
    },
    tiers: [tier('low'), tier('normal'), tier('high')],
    defaultPolicy: {
      intensity: 'normal',
      source: 'default',
      dailyCap: 2,
      urgentDailyCap: 1,
      minLevel: 'LA-2',
      channels: ['in_app', 'push'],
      quietWindow: { ...NIGHT_QUIET_WINDOW },
      quietEnabled: true,
      quietSource: 'default',
      nightWindow: { ...NIGHT_QUIET_WINDOW },
    },
    quiet: {
      start: '23:30',
      end: '07:00',
      source: 'profile',
      enabled: true,
      night: { ...NIGHT_QUIET_WINDOW },
      active: false,
      nextResumeAt: null,
      label: '免打扰时段 23:30–07:00；夜间 23:30–07:00 恒静默：当前可正常触达。',
    },
    counts: { deliveredToday: null, urgentToday: null, sameTypeToday: null },
    remaining: null,
    urgentRemaining: null,
    push: { available: false, transport: 'not_configured', note: '未接入真实推送通道，channels 只表示规则允许形态。' },
    consistency: { scope: 'server_db', note: '计数与配额以服务端数据库为准，同一用户多设备共享。' },
    ...over,
  }
}

function draft(over: Partial<ReminderDraft> = {}): ReminderDraft {
  return { intensity: 'normal', customEnabled: false, quietStart: '23:30', quietEnd: '07:00', ...over }
}

function render(over: Partial<ReminderSettingsPanelProps> = {}): string {
  const q = over.quota ?? quota()
  const d = over.draft ?? draftFromQuota(q)
  const props: ReminderSettingsPanelProps = {
    quota: q,
    silentLabel: '免打扰时段 23:30–07:00；夜间 23:30–07:00 恒静默',
    draft: d,
    review: reviewQuietDraft(d),
    reason: '',
    busy: false,
    formError: null,
    notice: null,
    onReason: () => undefined,
    onIntensity: () => undefined,
    onCustomToggle: () => undefined,
    onQuietTime: () => undefined,
    onSave: () => undefined,
    onRestoreDefault: () => undefined,
    ...over,
  }
  return renderToStaticMarkup(createElement(ReminderSettingsPanel, props))
}

describe('FE-03 · 夜间安全底线显式且不误导', () => {
  it('关闭自定义时明确给出夜间底线，不出现「关闭所有静默」', () => {
    const html = render({ draft: draft({ customEnabled: false }) })
    expect(html).toContain(NIGHT_BASELINE_TITLE)
    expect(html).toContain(NIGHT_LABEL)
    expect(html).toContain('只记录')
    expect(html).toContain('不能缩短或关闭')
    expect(html).toContain('自定义免打扰已关闭')
    expect(html).toContain('不是「关闭全部静默」')
    expect(html).not.toContain('已关闭所有静默')
    expect(html).not.toContain('关闭全部提醒')
  })

  it('夜间穿透只描述白名单与每日上限，不承诺已推送', () => {
    const html = render()
    expect(html).toContain('急性症状')
    expect(html).toContain('自伤风险')
    expect(html).toContain('设备无法通气')
    expect(html).toContain('每天最多穿透 1 次')
    expect(html).toContain('未接入真实推送通道')
    expect(html).not.toContain('已推送')
    expect(html).not.toContain('推送成功')
  })
})

describe('FE-03 · C-9 关闭态 / 不足 5 小时不打架', () => {
  it('关闭自定义不出现「不足 5 小时」，也不出现「可能打扰睡眠」', () => {
    const html = render({ draft: draft({ customEnabled: false }) })
    expect(html).not.toContain('不足 5 小时')
    expect(html).not.toContain('可能打扰睡眠')
  })

  it('自定义 4 小时：保留「不足 5 小时」，同时说明夜间仍静默、合并计算', () => {
    const html = render({ draft: draft({ customEnabled: true, quietStart: '13:00', quietEnd: '17:00' }) })
    expect(html).toContain('不足 5 小时')
    expect(html).toContain('不会缩短夜间')
    expect(html).toContain('合并')
    expect(html).toContain(NIGHT_LABEL)
    expect(html).not.toContain('可能打扰睡眠')
  })

  it('开启自定义但起止相同：给出明确阻止原因，不写 0 小时', () => {
    const html = render({ draft: draft({ customEnabled: true, quietStart: '07:00', quietEnd: '07:00' }) })
    expect(html).toContain('起止时间相同')
    expect(html).toContain('关闭自定义时段')
    expect(html).not.toContain('0 小时')
  })
})

describe('FE-03 · 全天静默如实呈现', () => {
  it('页面固定说明当前不支持全天静默', () => {
    expect(render()).toContain(ALL_DAY_QUIET_NOTE)
    expect(render()).toContain('不是全天不打扰')
    expect(render()).toContain('也不能关闭')
  })
})

describe('FE-03 · 缺失值不写 0', () => {
  it('计数 / 余量为 null 时显示「暂无数据」', () => {
    const html = render()
    expect(html).toContain('暂无数据')
    expect(html).not.toContain('0 条')
  })

  it('规则回显失败时降级为「暂无数据」，不猜结论', () => {
    const html = render({ silentLabel: null })
    expect(html).toContain('规则回显（RE-03）：暂无数据')
  })
})

describe('FE-03 · 强度三档与回默认入口', () => {
  it('三档按钮都渲染，当前档 aria-pressed=true，其余为 false', () => {
    const html = render({ draft: draft({ intensity: 'low' }) })
    expect(html).toContain('data-testid="fe03-intensity-low"')
    expect(html).toContain('data-testid="fe03-intensity-normal"')
    expect(html).toContain('data-testid="fe03-intensity-high"')
    expect((html.match(/aria-pressed="true"/g) ?? []).length).toBe(1)
    expect(html).toContain('aria-pressed="false"')
    expect(html).toContain('每天最多 1 条')
  })

  it('保存与一键回默认都在页面上，并说明即时生效与版本记录', () => {
    const html = render()
    expect(html).toContain('保存并立即生效')
    expect(html).toContain('一键回默认')
    expect(html).toContain('无需重启')
    expect(html).toContain('版本记录')
  })

  it('保存被阻止时按钮禁用，原因直接可见', () => {
    const html = render({ draft: draft({ customEnabled: true, quietStart: '07:00', quietEnd: '07:00' }) })
    expect(html).toContain('disabled=""')
    expect(html).toContain('起止时间相同')
  })
})

describe('FE-03 · 页面接线与无障碍静态门禁', () => {
  const page = src('src/app/settings/reminders/page.tsx')
  const panel = src('src/components/ReminderSettingsPanel.tsx')
  const profile = src('src/app/settings/profile/page.tsx')

  it('页面全部走 BE-08 / RE-03 接口，保存复用 profile，不新增接口', () => {
    expect(page).toContain('/api/reminders/quota')
    expect(page).toContain('/api/reminders/policy')
    expect(page).toContain("fetch('/api/profile'")
    expect(page).toContain('block: \'reminder\'')
    expect(page).toContain('AppBar')
    // 保存 / 回默认按钮在展示面板里，页面只负责取数与落库
    expect(panel).toContain('保存并立即生效')
    expect(panel).toContain('一键回默认')
  })

  it('设置页入口只在提醒策略块，不复制第二套编辑控件', () => {
    expect(profile).toContain('href="/settings/reminders"')
    expect(profile).toContain('打开提醒设置')
    expect(profile).not.toContain('免打扰开始')
  })

  it('320 宽 + 1.5 倍字号：可换行、可伸缩、无固定宽度', () => {
    for (const text of [page, panel]) {
      expect(text).not.toMatch(/\b(?:w|min-w|max-w)-\[\d+px\]/)
      expect(text).not.toContain('whitespace-nowrap')
      expect(text).not.toContain('truncate')
    }
    expect(panel).toContain('min-w-0')
    expect(panel).toContain('break-words')
    expect(panel).toContain('flex-wrap')
  })

  it('触控 ≥44pt 与焦点态沿用既有令牌', () => {
    expect(panel).toContain('min-h-touch')
    expect(panel).toContain('active:bg-surface-2')
    const result = checkA11y()
    expect(result.passed).toBe(true)
    expect(result.problems.filter((p) => p.includes('reminders'))).toHaveLength(0)
  })
})
