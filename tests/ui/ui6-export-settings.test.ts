/**
 * UI-6 导出与设置（PG-06 / PG-15 / PG-20 / PG-26 / PG-27，规范 §5.2.5/§5.4.2/§5.4.3）。
 *
 * 覆盖：复诊材料逐项勾选与默认脱敏、导出兜底；授权必要项不可关；
 * 会话标题与删除确认；消息预算与状态语义、只读跳转。判定与阈值不在本测试内。
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildMessageCenter, type DeliveryRow } from '@/lib/monitor/message-center'

function page(path: string): string {
  return readFileSync(join(process.cwd(), 'src/app', path), 'utf8')
}

function row(over: Partial<DeliveryRow>): DeliveryRow {
  return {
    id: 1,
    eventId: 1,
    channel: 'push',
    deliveredAt: new Date(2026, 2, 11, 8, 0, 0),
    suppressedReason: null,
    userFeedback: null,
    nightDate: '2026-03-10',
    eventType: 'leak',
    alertLevel: 'LA-2',
    ...over,
  }
}

const NOW = new Date(2026, 2, 11, 12, 0, 0)

describe('PG-15 复诊材料 · 字段勾选与脱敏（AC-31）', () => {
  const src = page('reports/visit-pack/page.tsx')

  it('字段逐项可勾选，默认勾选来自接口', () => {
    expect(src).toContain('aria-label={`勾选 ${row.label}`}')
    expect(src).toContain('defaultSelectedFields')
  })

  it('身份只读脱敏，不提供「显示全名」开关（Q6）', () => {
    expect(src).toContain('已脱敏')
    expect(src).toContain('仅支持脱敏')
    expect(src).not.toContain('显示全名')
    expect(src).not.toContain('确认显示全名')
  })

  it('敏感字段默认不勾选并就地标注', () => {
    expect(src).toContain('sensitiveFields')
    expect(src).toContain('默认不勾选')
  })

  it('至少勾 1 项才能导出', () => {
    expect(src).toContain('disabled={selected.size === 0}')
    expect(src).toContain('copy.exportHint')
    const copy = readFileSync(join(process.cwd(), 'src/lib/copy/visit-copy.ts'), 'utf8')
    expect(copy).toContain('至少勾选 1 项才能导出')
  })

  it('导出失败给截图/复制与人工服务两条替代路径', () => {
    expect(src).toContain('failure.fallback')
    expect(src).toContain('去人工服务单确认')
    expect(src).toContain('simulateFailure')
  })

  it('固定声明不随设置移除', () => {
    expect(src).toContain('pack.sourceStatement')
    expect(src).toContain('pack.aiDisclosure')
    expect(src).toContain('<PlaceholderBadge')
  })
})

describe('PG-20 隐私与授权（DP-01~04）', () => {
  const src = page('settings/privacy/page.tsx')

  it('授权逐项开关，撤回后说明影响', () => {
    expect(src).toContain('data.consents.map')
    expect(src).toContain('item.effect')
  })

  it('必要项不可关，标「必需，不可关」', () => {
    expect(src).toContain('disabled={item.core}')
    expect(src).toContain('必需，不可关')
  })

  it('家人共享链接失效状态可见', () => {
    expect(src).toContain('未启用或已失效')
  })

  it('导出为 JSON，注销需二次确认', () => {
    expect(src).toContain('/api/privacy/export')
    expect(src).toContain('我知道删除后不可恢复')
    expect(src).toContain('disabled={!confirmed || deleting}')
  })

  it('安全类提示不因撤回关闭', () => {
    expect(src).toContain('安全类提示与声明不会因撤回而关闭')
  })
})

describe('PG-26 会话管理（FR-CHAT-09）', () => {
  const src = page('sessions/page.tsx')

  it('列表给标题、时间与轮数', () => {
    expect(src).toContain('s.lastUserText ?? \'（未命名会话）\'')
    expect(src).toContain('s.turns')
    expect(src).toMatch(/toLocaleString[\s\S]{0,80}条消息/)
  })

  it('单条删除与全部清空都要二次确认，且删后不可恢复', () => {
    expect(src).toContain('删除后不可恢复')
    expect(src).toContain('清空全部会话消息？删除后不可恢复。')
    expect(src).toContain('删除立即生效且不可恢复')
  })

  it('空态给去对话出口', () => {
    expect(src).toContain("action=\"去对话\"")
  })
})

describe('PG-27 消息中心 · 预算与状态语义（§5.4.3）', () => {
  const src = page('messages/page.tsx')

  it('顶部固定显示今日剩余提醒额度', () => {
    expect(src).toContain('还可提醒 {data.budget.remaining} 次（共 {data.budget.limit} 次）')
  })

  it('空态给调整策略与摘要两个出口', () => {
    expect(src).toContain("label: '调整提醒策略'")
    expect(src).toContain("label: '看晨间摘要'")
  })

  it('消息只读，点击进对应落点页', () => {
    expect(src).toContain('item.href')
    expect(src).toContain('提醒历史只读')
  })

  it('已静默 / 已顺延 / 已合并 的状态文案来自同一份映射', () => {
    const view = buildMessageCenter({
      rows: [
        row({ id: 1, deliveredAt: null, suppressedReason: 'silent' }),
        row({ id: 2, deliveredAt: null, suppressedReason: 'budget' }),
        row({ id: 3, deliveredAt: null, suppressedReason: 'merge' }),
      ],
      now: NOW,
      budgetLimit: 2,
      silent: { active: true, label: '23:30–07:00 免打扰' },
    })
    const texts = view.items.map((i) => i.statusText)
    expect(texts).toContain('静默时段内只落库，不推送')
    expect(texts).toContain('当日打扰预算已用尽，顺延至次日')
    expect(texts).toContain('同一时段合并为一条')
    expect(view.budget.used).toBe(0)
    expect(view.budget.remaining).toBe(2)
  })

  it('LA-4 安全类不占非安全类预算', () => {
    const view = buildMessageCenter({
      rows: [row({ id: 1, alertLevel: 'LA-4' }), row({ id: 2, alertLevel: 'LA-2' })],
      now: NOW,
      budgetLimit: 2,
      silent: { active: false, label: '免打扰未开启' },
    })
    expect(view.budget.used).toBe(1)
    expect(view.budget.remaining).toBe(1)
  })

  it('消息跳转按事件类型落到指标 / 摘要 / 配对页', () => {
    const view = buildMessageCenter({
      rows: [
        row({ id: 1, eventType: 'leak' }),
        row({ id: 2, eventType: 'usage' }),
        row({ id: 3, eventType: 'device' }),
      ],
      now: NOW,
      budgetLimit: 2,
      silent: { active: false, label: '免打扰未开启' },
    })
    const hrefs = view.items.map((i) => i.href)
    expect(hrefs).toContain('/reports/metric?m=leak')
    expect(hrefs).toContain('/reports/morning')
    expect(hrefs).toContain('/setup')
  })
})

describe('PG-06 能力清单（FR-CHAT-03）', () => {
  const src = page('capabilities/page.tsx')

  it('未开通行不灰置，仍可点开说明', () => {
    expect(src).toContain('UNAVAILABLE_STATUS')
    expect(src).toContain('item.boundary')
  })

  it('六项与首页五项并轨，不再标「数量口径待确认」（Q3）', () => {
    expect(src).not.toContain('两处数量口径待产品确认')
    expect(src).not.toContain('智能交互')
    expect(src).not.toContain('不计入能力入口')
    expect(src).toContain('暂未开放')
  })
})
