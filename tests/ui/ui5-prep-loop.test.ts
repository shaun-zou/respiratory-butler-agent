/**
 * UI-5 准备闭环（PG-07 / PG-08 / PG-09 / PG-10 / PG-11 / PG-12，规范 §5.3.6/§5.4.2）。
 *
 * 重点：睡前清单仍是 5 项但按 3 组展示；PG-10 用确定性映射给一条纠正 + 二选一；
 * 入口落点统一到 /using。判定、阈值与话术原文沿用既有实现。
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  READINESS_GROUPS,
  READINESS_ITEMS,
  emptyReadiness,
  groupReadiness,
  readinessView,
  toggleReadiness,
} from '@/lib/prep/readiness'
import {
  SAMPLE_EVENTS,
  buildUsingCorrection,
  correctionSentences,
  visibleEvents,
  type LiveEventKind,
} from '@/lib/live/using-correction'

function page(path: string): string {
  return readFileSync(join(process.cwd(), 'src/app', path), 'utf8')
}

const KINDS: LiveEventKind[] = ['leak_spike', 'mask_off', 'dry_mouth', 'mask_pressure']

describe('PG-09 睡前清单 · 3 组 5 项（§5.4.2，FR-PREP-10）', () => {
  it('分组只重排顺序，项数与内容不变', () => {
    const grouped = READINESS_GROUPS.flatMap((g) => [...g.itemIds])
    expect([...grouped].sort()).toEqual(READINESS_ITEMS.map((i) => i.id).sort())
    expect(grouped).toHaveLength(5)
  })

  it('三组名称与规范一致', () => {
    expect(READINESS_GROUPS.map((g) => g.label)).toEqual(['水与耗材', '面罩与头带', '管路与电源'])
    expect(READINESS_GROUPS.map((g) => g.itemIds.length)).toEqual([1, 2, 2])
  })

  it('分组后仍按 24 小时抑制口径统计完成数', () => {
    const now = new Date(2026, 2, 11, 22, 0, 0)
    let state = emptyReadiness()
    state = toggleReadiness(state, 'mask', now)
    const groups = groupReadiness(readinessView(state, now))
    expect(groups[1]?.doneCount).toBe(1)
    expect(groups[1]?.total).toBe(2)
    expect(groups.reduce((sum, g) => sum + g.total, 0)).toBe(5)
  })

  it('页面只渲染 3 个组级勾选，5 个检查点降为条内提示（Q9）', () => {
    const src = page('readiness/page.tsx')
    expect(src).toContain('groupReadiness(view)')
    expect(src).toContain('group.label')
    expect(src).toContain('toggleReadinessGroup')
    expect(src).toContain('完成 {view.rowDoneCount}/{view.rowTotal} 条')
    expect(src).toContain('24 小时内不再提醒')
    // 源码里只有一个 checkbox 元素（组级），不再逐项渲染勾选框
    expect((src.match(/type="checkbox"/g) ?? []).length).toBe(1)
    expect(src).not.toContain('item.hint')
  })
})

describe('PG-10 使用当下纠错 · 确定性映射（§5.3.6，AC-26）', () => {
  it('四类事件都有即时纠正，且只给一个主行动', () => {
    for (const kind of KINDS) {
      const correction = buildUsingCorrection(kind)
      expect(correction.kind).toBe(kind)
      expect(correction.headline.length).toBeGreaterThan(0)
      expect(correction.action.length).toBeGreaterThan(0)
      expect(correction.checklist.length).toBeLessThanOrEqual(3)
    }
  })

  it('单条回答 ≤3 句，不出现治疗参数与调压说法', () => {
    for (const kind of KINDS) {
      const correction = buildUsingCorrection(kind)
      const text = correctionSentences(correction).join('')
      const sentences = text.split(/(?<=[。！？])/).filter((s) => s.trim().length > 0)
      expect(sentences.length).toBeLessThanOrEqual(3)
      expect(text).not.toMatch(/cmH2O|压力值|把压力|调高|调低|剂量/)
    }
  })

  it('不追责、不用评判词（语气规则 §3.2/§3.5）', () => {
    for (const kind of KINDS) {
      const text = [buildUsingCorrection(kind).headline, buildUsingCorrection(kind).action].join('')
      expect(text).not.toMatch(/！|失败|不达标|又摘|必须|赶紧/)
    }
  })

  it('夜间只保留最近一条事件，避免打断（§6.4）', () => {
    expect(visibleEvents(false)).toHaveLength(3)
    expect(visibleEvents(true)).toHaveLength(1)
    expect(visibleEvents(true)[0]).toEqual(SAMPLE_EVENTS[0])
  })

  it('示例事件流固定 3 条并标注确认状态', () => {
    expect(SAMPLE_EVENTS).toHaveLength(3)
    for (const event of SAMPLE_EVENTS) {
      expect(event.id).toMatch(/^EV-\d{2}$/)
      expect(typeof event.confirmed).toBe('boolean')
    }
  })
})

describe('PG-10 页面 · 两个出口与无数据版（§5.3.6）', () => {
  const src = page('using/page.tsx')

  it('一条即时纠正 + 「解决了吗」二选一', () => {
    expect(src).toContain('已解决')
    expect(src).toContain('还没解决')
  })

  it('未解决给自查清单与转人工，不循环追问', () => {
    expect(src).toContain('correction.checklist')
    expect(src).toContain('转人工')
  })

  it('设备未连接走无数据版，给配对出口', () => {
    expect(src).toContain('data.online')
    expect(src).toContain("href: '/setup'")
  })

  it('夜间只出短句，事件流标「示例数据，待审核」', () => {
    expect(src).toContain('夜间只给一句纠正和一个动作')
    expect(src).toContain('示例数据，待审核')
  })

  it('接口只读：只有 GET，不含写入与模型调用', () => {
    const api = readFileSync(join(process.cwd(), 'src/app/api/live/using/route.ts'), 'utf8')
    expect(api).toContain('export async function GET')
    expect(api).not.toContain('export async function POST')
    expect(api).not.toContain('openai')
    expect(api).toContain('SAMPLE_EVENTS')
  })
})

describe('入口落点统一到 /using（§4.4）', () => {
  it('首页「实时监测」→ /using', () => {
    expect(page('page.tsx')).toContain("href: '/using'")
  })

  it('佩戴前卡点与睡前清单都保留使用中入口', () => {
    expect(page('prewear/page.tsx')).toContain('href="/using"')
    expect(page('readiness/page.tsx')).toContain('href="/using"')
  })
})

describe('PG-07 / PG-11 / PG-12 关键交互保留', () => {
  it('配对 ≤3 步、卡住可转人工、失败 3 次给自查（AC-07）', () => {
    const src = page('setup/page.tsx')
    expect(src).toContain('卡住了')
    expect(src).toContain('自查清单')
    expect(src).toContain('转人工')
  })

  it('摘机承接：原因归类 + 1 条改进 + 「今晚换一种方式开始」（FR-PREP-13）', () => {
    const src = page('disconnect/page.tsx')
    expect(src).toContain('选一个最接近的原因')
    expect(src).toContain('今晚只改这一件')
    expect(src).toContain('今晚换一种方式开始')
  })

  it('方案与画像：编辑保留变更理由，可恢复上一版（AC-08/11）', () => {
    const src = page('settings/profile/page.tsx')
    expect(src).toContain('为什么改')
    expect(src).toContain('保存这一版')
    expect(src).toMatch(/恢复上一版|回滚/)
  })
})
