/**
 * M2-1 FE-02 血氧联动置顶卡（PRD AR-09；AC-12 缺失沉默 / AC-20a 无障碍）。
 *
 * 验收编号追溯见 docs/m2/fe-02-ac-trace.md：本用例只按实际覆盖挂 AR-09、AC-12（缺失沉默、
 * 不写 0）与 AC-20a（320 / 1.5 倍字号不溢出、44pt），不挂 PB-3 无设备入口相关编号
 * （那属 M1 独立门禁，与本卡无关）。
 *
 * 覆盖 FE-02 的交互口径：
 * - 有卡：placement.slot=morning_top 时在摘要顶部出卡，给累计分钟 + 唯一转人工出口；
 * - 无卡 / 夜间不显示 / 五类缺失：night_record_only、below_threshold、unsupported、parse_error、null；
 * - 重复保留：status=duplicate 且 record.delivered=true 仍出卡（刷新不消失），FE 不发事件；
 * - 只做站内强标记：push=false，不出现推送与埋点调用。
 *
 * 阈值、AR 话术原文与判定语义不在本测试范围内，也不得在此改写。
 */

import { createElement } from 'react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Spo2LinkCard } from '@/components/Spo2LinkCard'
import { AR_TEMPLATES } from '@/lib/agent/templates'
import { disclaimerText } from '@/lib/guard/disclaimers'
import type { Spo2LinkPlacement, Spo2LinkPayload } from '@/lib/reports/morning'
import {
  buildSpo2LinkCard,
  SPO2_LINK_CARD_LABEL,
  SPO2_LINK_CARD_NOTE,
} from '@/lib/reports/spo2-link-view'

const TOP: Spo2LinkPlacement = {
  slot: 'morning_top',
  order: 0,
  strongMark: true,
  channel: 'in_app',
  push: false,
}

function link(over: Partial<Spo2LinkPayload> = {}): Spo2LinkPayload {
  const base: Spo2LinkPayload = {
    status: 'linked',
    ruleId: 'AR-09',
    level: 'LA-3',
    surface: 'morning_digest',
    deliver: true,
    recordOnly: false,
    minutes: 18,
    reason: null,
    dedupeKey: 'SN-0001|2026-12-20|spo2_low',
    dedupeWindowHours: 24,
    threshold: { spo2LowThreshold: 88, spo2LowMinutes: 12 },
    vars: { spo2_minutes: 18 },
    deferredTo: null,
    placement: TOP,
    record: {
      action: 'inserted',
      recorded: true,
      duplicate: false,
      delivered: true,
      id: 1,
      key: 'SN-0001|2026-12-20|spo2_low',
      at: '2026-12-21T07:02:00.000Z',
    },
  }
  return { ...base, ...over }
}

/** 夜间只落库：placement 为空、record 未触达 */
function nightRecordOnly(): Spo2LinkPayload {
  return link({
    status: 'night_record_only',
    surface: 'night_record_only',
    deliver: false,
    recordOnly: true,
    reason: 'night_silent',
    placement: null,
    record: {
      action: 'inserted',
      recorded: true,
      duplicate: false,
      delivered: false,
      id: 2,
      key: 'SN-0001|2026-12-20|spo2_low',
      at: '2026-12-20T23:40:00.000Z',
    },
  })
}

describe('M2-1 FE-02 置顶卡 · 有卡（AR-09，唯一转人工出口）', () => {
  it('linked + placement=morning_top：出卡，展示累计分钟与 AR-09 话术', () => {
    const view = buildSpo2LinkCard(link())
    expect(view).not.toBeNull()
    expect(view?.label).toBe(SPO2_LINK_CARD_LABEL)
    expect(view?.note).toBe(SPO2_LINK_CARD_NOTE)
    expect(view?.note).toBe('仅站内提醒，不新增推送')
    expect(view?.headline).toBe('昨夜血氧有 18 分钟低于 88%。这需要专业评估，建议尽快到呼吸科就诊。')
    // 88 / 12 分钟口径不在前端重算：文案里的 18 与阈值 88 都来自接口与台账
    expect(view?.headline).toContain('18 分钟')
    expect(view?.headline).toContain('88%')
  })

  it('话术带 AR-09 的强制声明 SA-3（短版）', () => {
    const view = buildSpo2LinkCard(link())
    expect(view?.disclaimer).toBe(disclaimerText('SA-3', { short: true }))
  })

  it('出口只保留「转人工」，不挂会把 AR-09 误导成急诊的就医指引', () => {
    const ar09 = AR_TEMPLATES.find((t) => t.id === 'AR-09')
    // 台账里仍有「就医指引」，但对话侧该问句会落到 SA-6（120/急诊），与 AR-09 层级冲突，
    // 且摘要触达后同夜为 duplicate，对话无法稳定复现 AR-09，因此本轮不挂该出口。
    expect(ar09?.exits).toContain('转人工')
    const view = buildSpo2LinkCard(link())
    expect(view?.exits).toEqual([{ label: '转人工', href: '/handoff' }])
    expect(view?.exits.some((e) => e.label === '就医指引')).toBe(false)
    for (const exit of view?.exits ?? []) {
      expect(exit.href.startsWith('/')).toBe(true)
      expect(exit.href).not.toContain('chat?q=')
      expect(exit.href).not.toContain('undefined')
    }
  })

  it('正文保留 AR-09 的呼吸科建议，不出现急诊话术', () => {
    const view = buildSpo2LinkCard(link())
    expect(view?.headline).toContain('呼吸科就诊')
    expect(JSON.stringify(view)).not.toMatch(/120|急诊|SA-6/)
  })
})

describe('M2-1 FE-02 置顶卡 · 无卡与五类缺失（AC-12 缺失沉默，缺失不当 0）', () => {
  it('没有联动载荷（null）不出卡', () => {
    expect(buildSpo2LinkCard(null)).toBeNull()
    expect(buildSpo2LinkCard(undefined)).toBeNull()
  })

  it('夜间只落库：night_record_only 不出卡', () => {
    const night = nightRecordOnly()
    expect(night.placement).toBeNull()
    expect(buildSpo2LinkCard(night)).toBeNull()
  })

  it('未达阈值：below_threshold 不出卡，也不把分钟数当结论', () => {
    const below = link({
      status: 'below_threshold',
      ruleId: null,
      level: null,
      surface: null,
      deliver: false,
      minutes: 5,
      reason: 'below_threshold',
      vars: null,
      placement: null,
      record: {
        action: 'skipped',
        recorded: false,
        duplicate: false,
        delivered: false,
        id: null,
        key: 'SN-0001|2026-12-20|spo2_low',
        at: '2026-12-21T07:02:00.000Z',
      },
    })
    expect(buildSpo2LinkCard(below)).toBeNull()
  })

  it('五类缺失一律不出卡：unsupported / parse_error / no_samples / null / placement 缺失', () => {
    const unsupported = link({
      status: 'unsupported',
      minutes: null,
      reason: 'unsupported',
      deliver: false,
      surface: null,
      placement: null,
      vars: null,
    })
    const parseError = link({
      status: 'parse_error',
      minutes: null,
      reason: 'parse_error',
      deliver: false,
      surface: null,
      placement: null,
      vars: null,
    })
    const noSamples = link({
      status: 'no_samples',
      minutes: null,
      reason: 'no_samples',
      deliver: false,
      surface: null,
      placement: null,
      vars: null,
    })
    for (const missing of [unsupported, parseError, noSamples]) {
      expect(buildSpo2LinkCard(missing)).toBeNull()
    }
    // 防御：即使 placement 误给了，分钟数缺失也不出卡，更不能显示 0
    expect(buildSpo2LinkCard(link({ minutes: null, vars: null }))).toBeNull()
    expect(buildSpo2LinkCard(link({ placement: null }))).toBeNull()
  })

  it('不给推送：placement.push=false 才出卡，push=true 一律不出卡', () => {
    const pushed = link({ placement: { ...TOP, push: false, strongMark: true } })
    expect(buildSpo2LinkCard(pushed)).not.toBeNull()
    // 接口契约是 push=false（字面量类型），这里用断言模拟契约被改坏的防御分支
    const broken = link({ placement: { ...TOP, push: true } as unknown as Spo2LinkPlacement })
    expect(buildSpo2LinkCard(broken)).toBeNull()
  })
})

describe('M2-1 FE-02 置顶卡 · 重复保留（duplicate + delivered，同夜合并为 1 条）', () => {
  it('同一治疗夜重复打开：卡片仍保留，文案与首次一致（刷新后不消失）', () => {
    const first = buildSpo2LinkCard(link())
    const again = buildSpo2LinkCard(
      link({
        status: 'duplicate',
        reason: 'dedupe',
        surface: null,
        deliver: false,
        recordOnly: true,
        record: {
          action: 'duplicate',
          recorded: false,
          duplicate: true,
          delivered: true,
          id: 1,
          key: 'SN-0001|2026-12-20|spo2_low',
          at: '2026-12-21T07:20:00.000Z',
        },
      }),
    )
    expect(again).not.toBeNull()
    expect(again?.headline).toBe(first?.headline)
    expect(again?.exits).toEqual(first?.exits)
  })

  it('duplicate 但从未触达（delivered=false / record=null）不出卡，避免凭空造卡', () => {
    const notDelivered = link({
      status: 'duplicate',
      reason: 'dedupe',
      deliver: false,
      surface: null,
      recordOnly: true,
      record: {
        action: 'duplicate',
        recorded: false,
        duplicate: true,
        delivered: false,
        id: 3,
        key: 'SN-0001|2026-12-20|spo2_low',
        at: '2026-12-21T07:20:00.000Z',
      },
    })
    expect(buildSpo2LinkCard(notDelivered)).toBeNull()
    expect(buildSpo2LinkCard(link({ status: 'duplicate', record: null }))).toBeNull()
  })
})

describe('M2-1 FE-02 置顶卡 · 组件渲染（AC-20a 无障碍与不抢主线）', () => {
  const view = buildSpo2LinkCard(link())!
  const html = renderToStaticMarkup(createElement(Spo2LinkCard, { view }))

  it('渲染 AR-09 事实句、SA-3 与唯一出口「转人工」', () => {
    expect(html).toContain('昨夜血氧有 18 分钟低于 88%')
    expect(html).toContain('呼吸科就诊')
    expect(html).toContain(disclaimerText('SA-3', { short: true }))
    expect(html).toContain('href="/handoff"')
    expect(html).toContain('aria-label="昨夜血氧提醒"')
    // 不保留会把呼吸科建议误导成急诊（SA-6 / 120）的出口
    expect(html).not.toContain('就医指引')
    expect(html).not.toContain('/chat?q=')
    expect(html).not.toMatch(/拨打 120|急诊|立即联系/)
  })

  it('可点元素 ≥44pt（min-h-touch），焦点态沿用全局 :focus-visible', () => {
    expect((html.match(/min-h-touch/g) ?? []).length).toBe(1)
    const source = readFileSync(join(process.cwd(), 'src/components/Spo2LinkCard.tsx'), 'utf8')
    expect(source).not.toContain('outline-none')
    expect(source).not.toContain('focus:outline')
  })

  it('只用链接，不发请求、不发埋点、不弹通知', () => {
    expect(html).not.toContain('<button')
    const source = readFileSync(join(process.cwd(), 'src/components/Spo2LinkCard.tsx'), 'utf8')
    for (const forbidden of ['fetch(', 'track(', 'Notification', 'serviceWorker', 'push(']) {
      expect(source).not.toContain(forbidden)
    }
  })

  it('不抢「指标 / 结论 / 建议」主线：不用 display 级数字，保持小体量', () => {
    expect(html).not.toContain('text-display')
    const source = readFileSync(join(process.cwd(), 'src/components/Spo2LinkCard.tsx'), 'utf8')
    expect(source).toContain('text-sm')
    expect((html.match(/<p/g) ?? []).length).toBeLessThanOrEqual(2)
  })

  it('320 宽 / 1.5 倍字号不横向溢出：可换行且不锁宽', () => {
    expect(html).toContain('flex-wrap')
    expect(html).toContain('break-words')
    expect(html).toContain('min-w-0')
    const source = readFileSync(join(process.cwd(), 'src/components/Spo2LinkCard.tsx'), 'utf8')
    expect(source).not.toContain('whitespace-nowrap')
    expect(source).not.toMatch(/\bw-\[/)
  })
})

describe('M2-1 FE-02 页面落点 · 晨间摘要首屏顶部（placement.slot=morning_top）', () => {
  const page = readFileSync(join(process.cwd(), 'src/app/reports/morning/page.tsx'), 'utf8')

  it('读取 spo2Link 后出卡，卡片排在指标 / 结论 / 建议主线之前', () => {
    expect(page).toContain("from '@/lib/reports/spo2-link-view'")
    expect(page).toContain('buildSpo2LinkCard(payload.spo2Link)')
    const card = page.indexOf('<Spo2LinkCard')
    const mainline = page.indexOf('昨夜 · ')
    expect(card).toBeGreaterThan(-1)
    expect(mainline).toBeGreaterThan(-1)
    expect(card).toBeLessThan(mainline)
  })

  it('页面不新增推送与埋点：出卡只读接口，不发事件', () => {
    for (const forbidden of ['mon_alert_delivered', 'Notification', 'serviceWorker']) {
      expect(page).not.toContain(forbidden)
    }
  })
})
