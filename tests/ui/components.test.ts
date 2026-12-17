/**
 * UI-1/UI-2 基础组件（规范 §7.3）。
 *
 * 用 react-dom/server 渲染静态标记做断言，不引入重型测试框架。
 */

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { AppBar, AppBarAction } from '@/components/AppBar'
import { GradeChip } from '@/components/GradeChip'
import { PlaceholderBadge, SAMPLE_DATA_LABEL } from '@/components/PlaceholderBadge'
import { SampleNote } from '@/components/SampleNote'
import { StateBlock } from '@/components/StateBlock'
import { ReportFooter, SummaryCard } from '@/components/cards'

const html = (node: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(node)

describe('AppBar · 48pt 顶栏', () => {
  it('包含返回、标题与右 action，高度用 topbar 令牌', () => {
    const out = html(
      createElement(AppBar, {
        title: '对话',
        backHref: '/',
        backLabel: '首页',
        right: createElement(AppBarAction, { href: '/handoff', label: '转人工', children: '转人工' }),
      }),
    )
    expect(out).toContain('min-h-topbar')
    expect(out).toContain('href="/"')
    expect(out).toContain('对话')
    expect(out).toContain('href="/handoff"')
    expect(out).toContain('min-h-touch')
  })

  it('夜间态只显示「夜间」+ 注入的时间，不出现返回', () => {
    const out = html(createElement(AppBar, { title: '对话', night: true, timeLabel: '23:40' }))
    expect(out).toContain('夜间')
    expect(out).toContain('23:40')
    expect(out).toContain('bg-night-bg')
    expect(out).not.toContain('←')
  })
})

describe('StateBlock · 五态 + 夜间', () => {
  it('加载态用 status/aria-busy，且不出现「请稍候」', () => {
    const out = html(createElement(StateBlock, { kind: 'loading' }))
    expect(out).toContain('role="status"')
    expect(out).toContain('aria-busy="true"')
    expect(out).not.toContain('请稍候')
    expect(out).toContain('正在读取数据')
  })

  it('空态给一个主行动，不评判用户', () => {
    const out = html(
      createElement(StateBlock, {
        kind: 'empty',
        text: '昨夜未使用。',
        action: { label: '记录昨晚感受', href: '/disconnect' },
      }),
    )
    expect(out).toContain('昨夜未使用。')
    expect(out).toContain('href="/disconnect"')
    expect(out).toContain('min-h-touch')
  })

  it('部分数据态只加样本标签，不用警示色', () => {
    const out = html(createElement(StateBlock, { kind: 'partial', sampleNights: 5 }))
    expect(out).toContain('参考了 5 个夜晚')
    expect(out).not.toContain('watch')
  })

  it('降级态给两个出口，且不用红色', () => {
    const out = html(
      createElement(StateBlock, {
        kind: 'degraded',
        action: { label: '重新描述', href: '/chat' },
        secondaryAction: { label: '转人工', href: '/handoff' },
      }),
    )
    expect(out).toContain('这次没生成好')
    expect(out).toContain('重新描述')
    expect(out).toContain('转人工')
    expect(out).toContain('bg-watch-50')
    expect(out).not.toContain('action-')
  })

  it('错误态可重试，文案有出口', () => {
    const out = html(
      createElement(StateBlock, {
        kind: 'error',
        action: { label: '重试', onClick: () => {} },
      }),
    )
    expect(out).toContain('这次没加载出来')
    expect(out).toContain('重试')
    expect(out).toContain('<button')
  })

  it('未开通态说明「暂未开放」，不灰置入口', () => {
    const out = html(createElement(StateBlock, { kind: 'unavailable' }))
    expect(out).toContain('暂未开放')
  })

  it('夜间态用夜间底与 18px 正文，不出现动效类', () => {
    const out = html(createElement(StateBlock, { kind: 'night' }))
    expect(out).toContain('bg-night-surface')
    expect(out).toContain('text-night')
    expect(out).not.toContain('animate-')
  })

  it('兼容旧调用：action 传字符串 + onAction', () => {
    const out = html(createElement(StateBlock, { kind: 'empty', text: '暂无数据', action: '去配对', onAction: () => {} }))
    expect(out).toContain('去配对')
    expect(out).toContain('<button')
  })
})

describe('GradeChip · 三档结论', () => {
  it('图标 + 文字 + 颜色三通道，文字取规则引擎既有词', () => {
    const good = html(createElement(GradeChip, { grade: 'GOOD' }))
    expect(good).toContain('✓')
    expect(good).toContain('良好')
    expect(good).toContain('good-700')

    const watch = html(createElement(GradeChip, { grade: 'WATCH' }))
    expect(watch).toContain('!')
    expect(watch).toContain('需关注')

    const action = html(createElement(GradeChip, { grade: 'ACTION' }))
    expect(action).toContain('→')
    expect(action).toContain('建议处理')
  })

  it('label 由调用方传入时优先（不前端另拼）', () => {
    const out = html(createElement(GradeChip, { grade: 'ACTION', label: '建议处理' }))
    expect(out).toContain('建议处理')
  })
})

describe('示例数据与页脚', () => {
  it('占位徽标默认文案为「示例数据，待审核」', () => {
    expect(SAMPLE_DATA_LABEL).toBe('示例数据，待审核')
    const out = html(createElement(PlaceholderBadge, {}))
    expect(out).toContain('示例数据，待审核')
  })

  it('数据量标注为「参考了 N 个夜晚」', () => {
    expect(html(createElement(SampleNote, { nights: 7 }))).toContain('参考了 7 个夜晚')
  })

  it('页脚三件套：数据范围与夜晚数、最近更新、计算方式', () => {
    const out = html(
      createElement(ReportFooter, {
        window: '12/08–12/14',
        nights: 7,
        lastUpdate: '12/14 08:00',
        ruleVersion: 'RULE-1.2.0',
      }),
    )
    expect(out).toContain('数据范围 12/08–12/14 · 共 7 个夜晚')
    expect(out).toContain('最近更新 12/14 08:00')
    expect(out).toContain('RULE-1.2.0')
  })

  it('摘要卡：display 字号 + 档位标签 + 样本量', () => {
    const out = html(
      createElement(SummaryCard, {
        title: '昨夜 · 12月14日',
        metrics: [{ label: '使用', value: '7.2 小时' }],
        conclusion: '昨夜整体平稳。',
        primaryAction: '看详情',
        sampleNote: '基于 5 晚',
        grade: 'GOOD',
        gradeLabel: '良好',
        isPlaceholder: true,
      }),
    )
    expect(out).toContain('text-display')
    expect(out).toContain('良好')
    expect(out).toContain('基于 5 晚')
    expect(out).toContain('示例数据，待审核')
  })
})
