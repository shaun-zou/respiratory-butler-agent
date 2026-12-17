/**
 * 全局文案清单与分区标题规格（UI文案清单 §1/§11）。
 *
 * 只锁定用户可见口径：不出现工程里程碑/内部编号、能力入口等术语；
 * 分区标题统一 16px/600/ink-900，上间距 24px，标题与内容 8px。
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Section } from '@/components/cards'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement } from 'react'
import { arTemplate } from '@/lib/agent/templates'

function src(path: string): string {
  return readFileSync(join(process.cwd(), path), 'utf8')
}

const PAGES = [
  'src/app/page.tsx',
  'src/app/chat/page.tsx',
  'src/app/handoff/page.tsx',
  'src/app/capabilities/page.tsx',
  'src/app/reports/morning/page.tsx',
  'src/app/reports/metric/page.tsx',
  'src/app/reports/trace/page.tsx',
  'src/app/reports/visit-pack/page.tsx',
  'src/app/sessions/page.tsx',
  'src/app/messages/page.tsx',
  'src/app/disclaimer/page.tsx',
  'src/app/settings/privacy/page.tsx',
] as const

describe('全局文案：不暴露工程术语与内部编号', () => {
  it('页面不含 M1/M2/Phase 1/首发版本不含/能力入口/工单/有效样本/规则版本/统计区间', () => {
    const forbidden = ['M1', 'M2', 'Phase 1', '首发版本不含', '能力入口', '工单', '有效样本', '规则版本', '统计区间']
    for (const file of PAGES) {
      const text = src(file)
      for (const word of forbidden) expect(text, `${file} 不应出现「${word}」`).not.toContain(word)
    }
  })

  it('就诊材料页不再出现 M1，身份脱敏说明改为当前版本', () => {
    const page = src('src/app/reports/visit-pack/page.tsx')
    expect(page).not.toContain('M1')
    expect(page).toContain('当前版本仅支持脱敏显示')
    expect(page).toContain('copy.pageTitle')
  })

  it('示例数据统一标「示例数据，待审核」', () => {
    expect(src('src/components/PlaceholderBadge.tsx')).toContain("'示例数据，待审核'")
    expect(src('src/lib/scenarios/visit-pack.ts')).toContain('示例数据，待审核')
  })
})

describe('分区标题规格：16px/600/ink-900，上间距 24px，标题-内容 8px', () => {
  const out = renderToStaticMarkup(createElement(Section, { title: '今晚要做的', desc: '说明', children: '内容' }))

  it('标题用 h2 + heading 令牌与 ink-900', () => {
    expect(out).toContain('<h2')
    expect(out).toContain('text-heading text-ink-900')
    expect(out).not.toContain('text-body-sm font-medium')
  })

  it('上间距 24px（mt-6），标题与内容 8px（mt-2）', () => {
    expect(out).toContain('mt-6')
    expect(out).toContain('mt-2')
    expect(out).not.toContain('mt-5')
  })

  it('说明行用 meta/ink-600，纵向排布防窄屏溢出', () => {
    expect(out).toContain('text-meta text-ink-600')
    expect(out).toContain('flex-col')
    expect(out).toContain('min-w-0')
  })
})

describe('PB-3 未就诊：AR-07/10/21/22 复诊措辞分支', () => {
  it('PB-3 全部改「就诊」，PB-1/2 保留「复诊」', () => {
    const ids = ['AR-07', 'AR-10', 'AR-21', 'AR-22']
    for (const id of ids) {
      const untreated = arTemplate(id, 'PB-3')
      const treated = arTemplate(id, 'PB-2')
      expect(untreated.template, id).not.toContain('复诊')
      expect(treated.template, id).toContain('复诊')
    }
    expect(arTemplate('AR-07', 'PB-3').exits).toContain('记入就诊清单')
    expect(arTemplate('AR-10', 'PB-3').exits).toContain('生成就诊材料')
    expect(arTemplate('AR-22', 'PB-3').exits).toContain('生成就诊问题清单')
  })

  it('未知 cohort 按未就诊中性口径处理', () => {
    for (const id of ['AR-07', 'AR-10', 'AR-21', 'AR-22']) {
      expect(arTemplate(id, 'unknown').template).toBe(arTemplate(id, 'PB-3').template)
    }
  })
})
