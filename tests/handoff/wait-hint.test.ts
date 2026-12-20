import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { disclaimerText } from '@/lib/guard/disclaimers'
import { SERVICE_HOURS_LABEL } from '@/lib/handoff/service-window'
import {
  REPLY_SLA_HOURS,
  SLA_LABEL_OPEN,
  WAIT_HINT_MINUTES,
  waitHintText,
} from '@/lib/handoff/sla'
import { ledgerItem, renderValue, valueOf } from '@/lib/placeholder'
import { VISIT_PACK_LAYOUT } from '@/lib/scenarios/visit-pack'

function read(path: string): string {
  return readFileSync(path, 'utf8')
}

describe('SA-5 对外等待口径 · 只有 P50 ≤3 才承诺 3 分钟', () => {
  it('P50 不可得时用「约 3–5 分钟」', () => {
    expect(waitHintText(null)).toBe('约 3–5 分钟')
    expect(waitHintText(undefined)).toBe('约 3–5 分钟')
    expect(waitHintText(Number.NaN)).toBe('约 3–5 分钟')
  })

  it('P50 ≤3 分钟才承诺「约 3 分钟」', () => {
    expect(waitHintText(3)).toBe('约 3 分钟')
    expect(waitHintText(2.4)).toBe('约 3 分钟')
  })

  it('P50 >3 分钟用区间口径', () => {
    expect(waitHintText(3.5)).toBe('约 3–5 分钟')
    expect(waitHintText(9)).toBe('约 3–5 分钟')
  })

  it('台账确认值固定为 3 分钟，且与常量一致', () => {
    expect(ledgerItem('wait_hint_minutes')?.currentValue).toBe(String(WAIT_HINT_MINUTES))
    expect(WAIT_HINT_MINUTES).toBe(3)
  })

  it('无实测数据时 SLA 用户侧文案不出现「约 3 分钟」与承诺符', () => {
    expect(SLA_LABEL_OPEN).toBe('预计等待约 3–5 分钟')
    expect(SLA_LABEL_OPEN).not.toContain('≤')
  })
})

describe('留言回复时限 · 24 自然小时', () => {
  it('台账确认值 24 小时与常量一致', () => {
    expect(ledgerItem('reply_sla_hours')?.currentValue).toBe(String(REPLY_SLA_HOURS))
    expect(REPLY_SLA_HOURS).toBe(24)
  })

  it('SA-5 服务/非服务时段都写 24 小时', () => {
    expect(disclaimerText('SA-5', { serviceOpen: true })).toContain('24 小时内回复')
    expect(disclaimerText('SA-5', { serviceOpen: false })).toContain('最长不超过 24 小时')
  })
})

describe('人工服务时段 09:00–21:00', () => {
  it('SA-5 与提示条共用同一时段文案', () => {
    expect(ledgerItem('agent_service_hours')?.currentValue).toBe('每日 9:00–21:00')
    expect(SERVICE_HOURS_LABEL).toBe('每日 9:00–21:00')
    expect(disclaimerText('SA-5', { serviceOpen: false })).toContain(SERVICE_HOURS_LABEL)
  })
})

describe('复诊材料版式（台账 visit_pack_layout）', () => {
  it('台账与代码同一口径，仍标「示例」', () => {
    const item = ledgerItem('visit_pack_layout')
    expect(item?.key).toBe(VISIT_PACK_LAYOUT.meta.key)
    expect(valueOf(VISIT_PACK_LAYOUT)).toContain('1–2 页')
    expect(renderValue(VISIT_PACK_LAYOUT).badge).toBe('示例')
  })

  it('打印版式 A4 / 16mm / 9pt 未变', () => {
    const css = read('src/app/globals.css')
    expect(css).toContain('size: A4')
    expect(css).toContain('margin: 16mm')
    expect(css).toContain('font-size: 9pt')
  })
})
