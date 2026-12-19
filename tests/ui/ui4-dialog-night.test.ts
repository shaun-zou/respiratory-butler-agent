/**
 * UI-4 对话与安全（PG-05 / PG-13 / PG-17 / PG-18 / PG-19，规范 §5.3/§6.4/§10.3/§10.4）。
 *
 * 只验证界面结构、出口数量、声明位置与浮层键盘可达；
 * 判定语义、夜间话术原文与出口集合沿用规则引擎，不在本测试内改写。
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { AppBar } from '@/components/AppBar'
import { ConfirmCard } from '@/components/ConfirmCard'
import { buildNightView, NIGHT_MISS_LIMIT } from '@/lib/scenarios/night-view'
import { NIGHT_EXITS, NIGHT_FIXED_TAIL } from '@/lib/scenarios/aa3-night'

function source(path: string): string {
  return readFileSync(join(process.cwd(), 'src/app', path), 'utf8')
}

function component(path: string): string {
  return readFileSync(join(process.cwd(), 'src/components', path), 'utf8')
}

function at(hour: number, minute = 0): Date {
  return new Date(2026, 2, 11, hour, minute, 0, 0)
}

describe('PG-05 对话页 · 出口与降级（§5.3.1/§5.3.2）', () => {
  const chat = source('chat/page.tsx')

  it('每轮出口最多 2 个，第三项起收进「更多」', () => {
    expect(chat).toContain('t.exits.slice(0, 2)')
    expect(chat).toContain('t.exits.slice(2)')
    expect(chat).toContain('更多')
  })

  it('消息列表是 role=log 且只在整条完成时播报', () => {
    expect(chat).toContain('role="log"')
    expect(chat).toContain('aria-live="polite"')
  })

  it('SA-1 取自声明唯一来源，不在页面内复制话术', () => {
    expect(chat).toContain("disclaimerText('SA-1'")
    expect(chat).not.toContain('我是健康管理助手，不做诊断、不开处方、不调整治疗参数。')
  })

  it('降级气泡给「重新描述 / 转人工」两个出口', () => {
    expect(chat).toMatch(/t\.degraded[\s\S]{0,600}重新描述[\s\S]{0,400}转人工/)
  })

  it('空态只给 SA-1 + 功能说明出口，不空白页', () => {
    expect(chat).toContain('turns.length === 0')
    expect(chat).toContain("label: '看看你能做什么', href: '/capabilities'")
  })

  it('转人工草稿必须先确认，页面不给静默提交入口', () => {
    expect(chat).toContain('提交前需要你确认')
    expect(chat).not.toContain('静默提交')
  })
})

describe('PG-13 夜间应答 · 极简与安全（§5.3.3/§6.4）', () => {
  const page = source('night/page.tsx')

  it('夜间的回答 ≤3 句，并以固定就医提示收尾', () => {
    const view = buildNightView({ text: '漏气', at: at(2, 30) })
    const sentences = view.conclusion.split(/(?<=[。！？])/).filter((s) => s.trim().length > 0)
    expect(view.minimal).toBe(true)
    expect(sentences.length).toBeLessThanOrEqual(3)
    expect(view.tail).toBe(NIGHT_FIXED_TAIL)
  })

  it('出口固定为「重新描述 / 转人工」，按钮不把字面当提问发送（Q2）', () => {
    const view = buildNightView({ text: '漏气', at: at(2, 30) })
    expect(view.exits).toEqual([...NIGHT_EXITS])
    expect(page).toContain('function rephrase')
    expect(page).not.toMatch(/onClick=\{\(\) => void send\(exit\)\}/)
    expect(page).not.toContain('照这个做')
    expect(page).not.toContain('明早看摘要')
  })

  it('高危立即跳出极简：SA-6 置顶 + 120 + 转人工', () => {
    const view = buildNightView({ text: '我胸口痛，喘不上气', at: at(2, 30) })
    expect(view.shortCircuited).toBe(true)
    expect(view.disclaimers).toContain('SA-6')
    expect(view.exits.some((e) => /120|急救|急诊/.test(e))).toBe(true)
    expect(view.exits.some((e) => /人工|顾问|转接/.test(e))).toBe(true)
    expect(page).toContain("disclaimerText('SA-6')")
    expect(page).toContain('tel:120')
  })

  it('连续 3 次未命中不再追问，给两个出口', () => {
    expect(NIGHT_MISS_LIMIT).toBe(3)
    const view = buildNightView({ text: '随便问问', at: at(2, 30), consecutiveMisses: NIGHT_MISS_LIMIT })
    expect(view.circuitBroken).toBe(true)
    expect(view.exits.length).toBe(2)
  })

  it('夜间无弹窗、无动效、不出现确认卡与快捷追问', () => {
    expect(page).not.toContain('ConfirmCard')
    expect(page).not.toContain('animate-')
  })

  it('夜间顶栏只有「夜间」+ 时间，没有消息与设置', () => {
    const out = renderToStaticMarkup(createElement(AppBar, { title: '夜间通道', night: true, timeLabel: '02:30' }))
    expect(out).toContain('夜间')
    expect(out).toContain('02:30')
    expect(out).not.toContain('消息')
    expect(out).not.toContain('设置')
  })
})

describe('PG-19 免责浮层 · 键盘可达（§5.4.2/§7.3）', () => {
  const overlay = component('DisclaimerOverlay.tsx')

  it('role=dialog + aria-modal + 标题关联', () => {
    expect(overlay).toContain('role="dialog"')
    expect(overlay).toContain('aria-modal="true"')
    expect(overlay).toContain('aria-labelledby="disclaimer-overlay-title"')
    expect(overlay).toContain('id="disclaimer-overlay-title"')
  })

  it('Esc 可关闭，关闭后焦点回到触发元素', () => {
    expect(overlay).toContain("event.key === 'Escape'")
    expect(overlay).toContain('restoreRef.current.focus()')
  })

  it('打开时聚焦「我知道了」，点遮罩也可关闭', () => {
    expect(overlay).toContain('closeRef.current?.focus()')
    expect(overlay).toContain('event.target === event.currentTarget')
  })

  it('不做「同意才能用」的强制勾选，只保留「我知道了」', () => {
    expect(overlay).toContain('我知道了')
    expect(overlay).not.toContain('type="checkbox"')
  })

  it('焦点陷阱：Tab / Shift+Tab 只在浮层内循环，不逃到背景', () => {
    expect(overlay).toContain("event.key !== 'Tab'")
    expect(overlay).toContain('dialogRef.current')
    expect(overlay).toContain('event.shiftKey')
    expect(overlay).toContain('last.focus()')
    expect(overlay).toContain('first.focus()')
    // 遮罩容器是焦点陷阱的边界
    expect(overlay).toContain('ref={dialogRef}')
  })
})

describe('PG-18 转人工承接（§5.3.5/§10.4，AC-15/AC-29）', () => {
  const page = source('handoff/page.tsx')

  it('SA-5 原文常驻，不折叠', () => {
    expect(page).toContain("disclaimerText('SA-5', { serviceOpen: service.open })")
  })

  it('用户侧不出现「≤3 分钟」，首次响应目标移入内部（Q5）', () => {
    expect(page).not.toContain('≤3 分钟')
    expect(page).not.toContain('首次响应目标')
    expect(page).not.toContain('≤{selected.sla.targetMinutes}')
  })

  it('显示服务时段与非服务时段兜底', () => {
    expect(page).toMatch(/service\.open/)
    expect(page).toContain('当前为非服务时段，可先留言、预约回电，或查看自助材料')
  })

  it('上下文自动携带，不让用户重述', () => {
    expect(page).toContain('你不需要再讲一遍')
  })

  it('服务单先「待确认」再提交，并有确认按钮', () => {
    expect(page).toContain("pending_confirm: '待你确认'")
    expect(page).toContain('确认并转人工')
    expect(page).toContain('提交前需要你确认')
  })

  it('排队超时有兜底：留言与预约回电', () => {
    expect(page).toContain('当前排队较长')
    expect(page).toContain('回复时间以服务时段为准')
    expect(page).toContain('预约回电')
    expect(page).toContain('提交留言')
  })
})

describe('确认卡默认焦点（AC-18）', () => {
  it('默认焦点在「不用」，第二个才是「加入」', () => {
    const out = renderToStaticMarkup(createElement(ConfirmCard, { title: '加入随访提醒', detail: '可 24 小时内撤销' }))
    expect(out).toContain('autofocus')
    expect(out.indexOf('不用</button>')).toBeLessThan(out.indexOf('加入</button>'))
    expect(out).toContain('可 24 小时内撤销')
  })
})
