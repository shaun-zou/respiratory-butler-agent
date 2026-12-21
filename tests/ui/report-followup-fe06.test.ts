/**
 * M2-2 FE-06 报告内追问下钻交互（PRD FR-RPT-08 / M2 范围 S4）。
 *
 * 验收追溯见 docs/m2/fe-06-ac-trace.md：本任务只做报告侧追问入口与回显，
 * 接口、路由与埋点由 BE-06 提供，本层不改 guard 判定、不改接口契约、不新增推送。
 *
 * 夹具来源：docs/m2/fe-06/fixtures.json 由 `docs/m2/fe-06/build-fixtures.ts`
 * 调用**真实接口** `POST /api/reports/followup` + 真实种子数据生成（非手写 payload）。
 */

import { createElement } from 'react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FollowupCard, type FollowupCardProps } from '@/components/FollowupCard'
import { ReportsBody } from '@/components/ReportsBody'
import { buildWeeklyReportPayload } from '@/lib/reports/weekly'
import {
  ANSWER_LEAD_MAX,
  CANDIDATES_PER_SCREEN,
  anchorRequestFields,
  answerParts,
  buildActionRequest,
  buildQuestionRequest,
  candidateActionLink,
  candidateScreen,
  deriveClientFollowupId,
  followupErrorView,
  metricFromAnchorPath,
  resolveFollowupSessionId,
  retryAvailable,
  splitAnswer,
  type FollowupResultView,
} from '@/lib/reports/followup-ui'
import fixtures from '../../docs/m2/fe-06/fixtures.json'

const METRIC = fixtures.metric.body as unknown as FollowupResultView
const DUPLICATE = fixtures.duplicate.body as unknown as FollowupResultView
const POPULATION = fixtures.population.body as unknown as FollowupResultView
const CANDIDATES = fixtures.candidates.body as unknown as FollowupResultView
const URGENT = fixtures.urgent.body as unknown as FollowupResultView

function render(over: Partial<FollowupCardProps> = {}): string {
  const props: FollowupCardProps = {
    status: 'idle',
    draft: '',
    result: null,
    error: null,
    expanded: false,
    candidatePage: 0,
    actionDone: null,
    actionError: null,
    canRetry: true,
    onDraftChange: () => {},
    onSubmit: () => {},
    onRetry: () => {},
    onToggleExpand: () => {},
    onPrevCandidates: () => {},
    onNextCandidates: () => {},
    onCandidateAction: () => {},
    onRetryAction: () => {},
    ...over,
  }
  return renderToStaticMarkup(createElement(FollowupCard, props))
}

function source(path: string): string {
  return readFileSync(join(process.cwd(), path), 'utf8')
}

describe('M2-2 FE-06 · 首段 120 字与服务端声明', () => {
  it('正文首段一律 ≤120 字，超长部分进入展开区', () => {
    for (const payload of [METRIC, POPULATION, DUPLICATE]) {
      const parts = answerParts(payload.answer!)
      expect(parts.lead.length).toBeGreaterThan(0)
      expect(parts.lead.length).toBeLessThanOrEqual(ANSWER_LEAD_MAX)
      expect(parts.canExpand).toBe(true)
      expect(parts.rest.length).toBeGreaterThan(0)
    }
  })

  it('截断优先落在标点处，不把数值或术语切成两半', () => {
    const long = `${'这是一段用于验证首段长度的说明文字。'.repeat(10)}`
    const { lead, rest } = splitAnswer(long)
    expect(lead.length).toBeLessThanOrEqual(ANSWER_LEAD_MAX)
    expect(lead.endsWith('…')).toBe(true)
    expect(rest.length).toBeGreaterThan(0)
    // 保留的最后一个字符必须是完整句子（句号），而不是半个词
    expect(lead.slice(0, -1).endsWith('。')).toBe(true)
  })

  it('声明不折叠、不截断：SA-1 在正文前，SA-3 固定最后一段', () => {
    const parts = answerParts(METRIC.answer!)
    expect(parts.before.join('')).toContain('我是健康管理助手')
    expect(parts.after.at(-1)).toContain('以上为健康管理建议')
    expect(parts.after.join('')).toContain('以上数据来自你的设备记录')
    // SA-2 / SA-3 不进入首段，也不随首段一起被截掉
    expect(parts.lead).not.toContain('以上数据来自你的设备记录')
    expect(parts.lead).not.toContain('以上为健康管理建议')
  })

  it('安全短路（L0 / SA-6）不截断，也不出展开按钮', () => {
    expect(URGENT.answer!.shortCircuited).toBe(true)
    const parts = answerParts(URGENT.answer!)
    expect(parts.canExpand).toBe(false)
    expect(parts.lead).toContain('请立即联系 120 或就近急诊，不要等待。')
    const out = render({ status: 'ready', result: URGENT })
    expect(out).toContain('请立即联系 120')
    expect(out).not.toContain('展开完整解释')
  })
})

describe('M2-2 FE-06 · 报告侧追问入口与回答回显', () => {
  it('入口在报告内，给出输入与提交，不出现月报 / 30 天入口', () => {
    const out = render()
    expect(out).toContain('aria-label="报告内追问"')
    expect(out).toContain('报告内追问')
    expect(out).toContain('aria-label="在报告里追问"')
    expect(out).toContain('问一句')
    expect(out).not.toContain('月报')
    expect(out).not.toContain('30 天')
    expect(out).not.toContain('undefined')
  })

  it('回答引用报告数据与口径，并给「回到原指标」链接（anchor.path）', () => {
    const parts = answerParts(METRIC.answer!)
    const out = render({ status: 'ready', result: METRIC })
    expect(out).toContain(parts.lead)
    expect(out).toContain('回到原指标')
    expect(out).toContain(`href="${METRIC.anchor!.path}"`)
    expect(METRIC.anchor!.path).toBe('/reports/metric?m=ahi')
    // 首段之外的完整解释默认收起
    expect(out).not.toContain(parts.rest)
    expect(out).toContain('展开完整解释')
  })

  it('展开后显示完整解释，展开按钮切换为收起', () => {
    const parts = answerParts(METRIC.answer!)
    const out = render({ status: 'ready', result: METRIC, expanded: true })
    expect(out).toContain(parts.rest)
    expect(out).toContain('收起完整解释')
    // SA-3 仍在展开内容之后（固定最后一段）
    expect(out.indexOf(parts.rest)).toBeLessThan(out.indexOf('以上为健康管理建议'))
  })

  it('同轮重复请求：回答照常显示，并说明未解决轮数不重复累计', () => {
    expect(DUPLICATE.duplicate).toBe(true)
    const out = render({ status: 'ready', result: DUPLICATE })
    expect(out).toContain('这一轮刚才已经问过')
    expect(out).toContain('未解决轮数不重复累计')
  })

  it('周报位不展示人群分位：人群追问只显示服务端文案与自身历史', () => {
    const out = render({ status: 'ready', result: POPULATION })
    expect(out).toContain('暂无可靠人群参照')
    expect(out).toContain('这次只做你近 14 晚的自身历史')
    // 人群说明在展开区完整可见，周报位不渲染任何分位
    const expanded = render({ status: 'ready', result: POPULATION, expanded: true })
    expect(expanded).toContain('不和具体某个人比较')
    expect(expanded).toContain('不做人群定级')
    expect(out).not.toContain('人群 P25')
    expect(expanded).not.toContain('人群 P25')
    expect(`${out}${expanded}`).not.toMatch(/P25|P50|P75/)
    expect(expanded).not.toContain('分位区间')
  })
})

describe('M2-2 FE-06 · 候选动作卡（单屏 ≤2 张）', () => {
  it('接口给 3 张候选卡时单屏只出 2 张，其余通过「换一批建议」翻页', () => {
    expect(CANDIDATES.candidates).toHaveLength(3)
    expect(CANDIDATES_PER_SCREEN).toBe(2)

    const first = render({ status: 'ready', result: CANDIDATES })
    expect(first).toContain('看趋势')
    expect(first).toContain('找人工')
    expect(first).not.toContain('记入复诊问题清单')
    expect(first).toContain('换一批建议')
    expect(first).toContain('连续 2 轮没有对上')

    const second = render({ status: 'ready', result: CANDIDATES, candidatePage: 1 })
    expect(second).toContain('记入复诊问题清单')
    expect(second).not.toContain('看趋势')
    expect(second).not.toContain('换一批建议')
  })

  it('分屏算法保证任何一页都不超过 2 张，页码越界自动收敛', () => {
    for (const page of [0, 1, 2, 9, -1]) {
      const screen = candidateScreen(CANDIDATES.candidates, page)
      expect(screen.items.length).toBeLessThanOrEqual(CANDIDATES_PER_SCREEN)
      expect(screen.page).toBeGreaterThanOrEqual(0)
      expect(screen.page).toBeLessThan(screen.pageCount)
    }
  })

  it('候选动作原样回填：action 与 path 都取自接口，不自造动作类型', () => {
    for (const candidate of CANDIDATES.candidates) {
      const body = buildActionRequest({
        sessionId: 's-fe06',
        followupId: CANDIDATES.followupId,
        action: candidate.action,
      })
      expect(body).toEqual({
        sessionId: 's-fe06',
        followupId: CANDIDATES.followupId,
        action: candidate.action,
      })
      expect(Object.keys(body).sort()).toEqual(['action', 'followupId', 'sessionId'])
      // 落点始终是接口给的 path
      expect(candidateActionLink(candidate).href).toBe(candidate.path)
    }
    expect(CANDIDATES.candidates.map((c) => c.action)).toEqual([
      'view_trend',
      'handoff',
      'save_to_visit',
    ])
  })

  it('动作回填成功给出「已记下」与基于 candidate.path 的出口', () => {
    const out = render({
      status: 'ready',
      result: CANDIDATES,
      actionDone: { candidateLabel: '找人工', linkLabel: '去转人工', href: '/handoff' },
    })
    expect(out).toContain('已记下你要「找人工」')
    expect(out).toContain('href="/handoff"')
    expect(out).toContain('去转人工')
  })

  it('动作回填失败只提示这一步没记上，保留原回答并给「再记一次」', () => {
    const out = render({
      status: 'ready',
      result: CANDIDATES,
      actionError: '这一轮追问已经不在了。重新问一次，再从建议里选下一步。',
    })
    expect(out).toContain('这一轮追问已经不在了')
    expect(out).toContain('再记一次')
    expect(out).toContain('连续 2 轮没有对上')
  })
})

describe('M2-2 FE-06 · 错误态可恢复、不伪造回答', () => {
  const answerMarker = 'KB-0201'

  it('500 取数失败：只给说明与出口，不产出任何回答文本', () => {
    const error = followupErrorView({ status: 500 })
    const out = render({ status: 'error', error })
    expect(error.kind).toBe('server')
    expect(out).toContain('这次没读出报告数据')
    expect(out).toContain('我不会在没有数据时编一个回答')
    expect(out).toContain('重试')
    expect(out).toContain('href="/chat"')
    expect(out).not.toContain(answerMarker)
    expect(out).not.toContain('最近一夜')
    // 取数失败没有 followupId 可回填，也不显示候选卡
    expect(out).not.toContain('换一批建议')
  })

  it('403 设备不属于当前账号：不给重试，转到转人工核对', () => {
    const error = followupErrorView({ status: 403, reason: 'device_not_owned' })
    const out = render({ status: 'error', error })
    expect(error.kind).toBe('forbidden')
    expect(out).toContain('这台设备不在当前账号下')
    expect(out).toContain('href="/handoff"')
    expect(out).not.toContain('重试')
  })

  it('404 轮次失效 / 设备未登记：可重新提问或回周报', () => {
    const lost = followupErrorView({ status: 404, reason: 'followup_not_found' })
    expect(lost.kind).toBe('not_found')
    expect(lost.text).toContain('重新问一次')
    expect(render({ status: 'error', error: lost })).toContain('href="/reports"')

    const noDevice = followupErrorView({ status: 404, reason: 'device_not_found' })
    expect(noDevice.retryLabel).toBe('重试')
    expect(noDevice.text).toContain('设备没有登记')
  })

  it('400 与网络失败都能重试，且不推进用户的理解成本', () => {
    const invalid = followupErrorView({ status: 400, reason: 'invalid_question' })
    expect(invalid.kind).toBe('invalid')
    expect(invalid.retryLabel).toBe('重新提交')
    expect(render({ status: 'error', error: invalid })).toContain('问题不能是空白')

    const network = followupErrorView({ network: true })
    expect(network.kind).toBe('network')
    expect(network.retryLabel).toBe('重试')
    expect(render({ status: 'error', error: network })).toContain('网络没连上')

    const slow = followupErrorView({ slow: true })
    expect(slow.kind).toBe('slow')
    expect(render({ status: 'error', error: slow })).toContain('网络有点慢')
  })

  it('所有错误分支都有标题、说明与至少一个出口', () => {
    const views = [
      followupErrorView({ status: 400 }),
      followupErrorView({ status: 403, reason: 'device_not_owned' }),
      followupErrorView({ status: 404 }),
      followupErrorView({ status: 500 }),
      followupErrorView({ network: true }),
      followupErrorView({ slow: true }),
      followupErrorView({}),
    ]
    for (const view of views) {
      expect(view.title.length).toBeGreaterThan(0)
      expect(view.text.length).toBeGreaterThan(0)
      expect(view.secondary.href.startsWith('/')).toBe(true)
      expect(view.retryLabel !== null || view.secondary.href.length > 0).toBe(true)
    }
  })
})

describe('M2-2 FE-06 · 请求接线（followupId / question / anchor.path / action）', () => {
  it('新问题请求带 followupId、question 与锚点，且不混入 action', () => {
    const body = buildQuestionRequest({
      sessionId: 's-web-1',
      followupId: 'fu-fe-00000001',
      question: '  AHI 是什么意思  ',
      anchorReport: 'weekly',
      anchor: METRIC.anchor,
    })
    expect(body).toEqual({
      sessionId: 's-web-1',
      followupId: 'fu-fe-00000001',
      question: 'AHI 是什么意思',
      anchorReport: 'weekly',
      metric: 'ahi',
      night: '2026-12-20',
    })
    expect('action' in body).toBe(false)
  })

  it('锚点指标可从 anchor.path 回退解析，非法值不写进请求', () => {
    expect(metricFromAnchorPath('/reports/metric?m=leak')).toBe('leak')
    expect(metricFromAnchorPath('/reports/trace?scope=weekly')).toBeNull()
    expect(metricFromAnchorPath(null)).toBeNull()
    expect(anchorRequestFields(null)).toEqual({})
    expect(
      anchorRequestFields({
        reportType: 'weekly',
        metric: null,
        nightDate: null,
        kbId: null,
        path: '/reports/metric?m=usage',
        anchorId: 'metric-usage',
      }),
    ).toEqual({ metric: 'usage' })
  })

  it('同轮重试 / 刷新后再问同一句得到同一 followupId，换问题才换键', () => {
    const base = { sessionId: 's-web-1', anchorReport: 'weekly' as const }
    const first = deriveClientFollowupId({ ...base, question: 'AHI 是什么意思' })
    const retry = deriveClientFollowupId({ ...base, question: '  AHI   是什么意思 ' })
    expect(retry).toBe(first)
    expect(first.startsWith('fu-fe-')).toBe(true)
    expect(deriveClientFollowupId({ ...base, question: '漏气怎么看' })).not.toBe(first)
    expect(
      deriveClientFollowupId({ sessionId: 's-web-2', anchorReport: 'weekly', question: 'AHI 是什么意思' }),
    ).not.toBe(first)
  })

  it('会话标识可写时复用，存储不可用时退回固定会话', () => {
    const store = new Map<string, string>()
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    } as unknown as Storage
    const first = resolveFollowupSessionId(storage)
    expect(resolveFollowupSessionId(storage)).toBe(first)
    const broken = {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {
        throw new Error('blocked')
      },
    } as unknown as Storage
    expect(resolveFollowupSessionId(broken)).toBe('s-local')
  })
})

describe('M2-2 FE-06 · 落点、视觉与文案约束', () => {
  it('入口挂在报告侧：周报页注入，渲染在对比卡之后、页脚之前', () => {
    const page = source('src/app/reports/page.tsx')
    expect(page).toContain("from '@/components/ReportFollowup'")
    expect(page).toContain('<ReportFollowup anchorReport="weekly" />')
    expect(page).toContain('followup={<ReportFollowup')
    // 不出现月报 / 30 天入口，也不出现人群追问位
    expect(page).not.toContain('月报')
    expect(page).not.toContain('30 天')
    expect(page).not.toContain('user_ask')

    const report = buildWeeklyReportPayload(
      Array.from({ length: 14 }, (_, i) => ({
        nightDate: `2026-03-${String(i + 1).padStart(2, '0')}`,
        usageMinutes: 420,
        adherenceOk: true,
        ahi: 4.1,
        leakMedian: 8,
        leakP95: 12.3,
        pressureAvg: null,
        pressureP95: null,
        interruptions: 0,
        sampleHours: 7,
        segmentCount: 5,
        quality: 'A' as const,
        isBackfilled: false,
      })),
      'v3',
    )
    const html = renderToStaticMarkup(
      createElement(ReportsBody, {
        report,
        comparison: null,
        comparisonError: null,
        onRetry: () => {},
        followup: createElement('section', { 'aria-label': '报告内追问' }),
      }),
    )
    const entryAt = html.indexOf('aria-label="报告内追问"')
    const footerAt = html.indexOf('<footer')
    expect(entryAt).toBeGreaterThan(-1)
    expect(footerAt).toBeGreaterThan(entryAt)
  })

  it('不新增推送：追问只走 HTTP 与站内链接', () => {
    const container = source('src/components/ReportFollowup.tsx')
    for (const forbidden of ['Notification', 'serviceWorker', 'push(', 'EventSource']) {
      expect(container, `不应出现 ${forbidden}`).not.toContain(forbidden)
    }
    expect(container).toContain("'/api/reports/followup'")
  })

  it('视觉沿用现有 token：320 宽 + 1.5 倍字号不溢出，可点元素 ≥44pt 且有按压 / 焦点态', () => {
    const card = source('src/components/FollowupCard.tsx')
    for (const token of ['break-words', 'min-w-0', 'flex-wrap', 'min-h-touch', 'min-h-input', 'active:']) {
      expect(card, `缺少 ${token}`).toContain(token)
    }
    for (const forbidden of ['whitespace-nowrap', 'truncate', 'outline-none', 'min-h-screen']) {
      expect(card, `不应出现 ${forbidden}`).not.toContain(forbidden)
    }
    expect(card).not.toMatch(/text-\[\d+px\]/)
    expect(card).not.toMatch(/\bw-\[\d+px\]/)
    // 焦点态由全局 :focus-visible 提供，组件不自造 outline
    const css = source('src/app/globals.css')
    expect(css).toContain(':focus-visible')
    expect(css).toContain('outline-offset: 2px')
  })

  it('文案无诊断、因果、分档与跨用户比较措辞', () => {
    const forbidden = [
      '因为',
      '导致',
      '由于',
      '引起',
      '造成',
      '所以',
      '正常',
      '异常',
      '严重',
      '轻度',
      '确诊',
      '治愈',
      '疗效',
      '比同龄人',
    ]
    const outputs = [
      render(),
      render({ status: 'ready', result: METRIC }),
      render({ status: 'ready', result: POPULATION }),
      render({ status: 'ready', result: CANDIDATES }),
      render({ status: 'ready', result: URGENT }),
      render({ status: 'error', error: followupErrorView({ status: 500 }) }),
    ]
    for (const out of outputs) {
      for (const word of forbidden) expect(out, `不应出现「${word}」`).not.toContain(word)
    }
    // 组件自有文案（不含接口文案）同样不含诊断 / 因果词
    const card = source('src/components/FollowupCard.tsx')
    for (const word of forbidden) expect(card, `组件文案不应出现「${word}」`).not.toContain(word)
  })
})

describe('M2-2 FE-06 收口 · P2-1 重试只针对本次失败请求', () => {
  it('空白提交没有待重试请求：不显示「重新提交」，也不能用上一轮顶替', () => {
    const invalid = followupErrorView({ status: 400, reason: 'invalid_question' })
    const out = render({ status: 'error', error: invalid, canRetry: false })
    expect(out).toContain('问题不能是空白')
    // 没有本次失败请求时不渲染重试按钮，只保留回周报出口
    expect(out).not.toContain('重新提交')
    expect(out).toContain('href="/reports"')

    expect(retryAvailable(invalid, null)).toBe(false)
    expect(retryAvailable(invalid, { followupId: 'fu-fe-00000001' })).toBe(true)
    // 本身不给重试的错误（403 / 404 轮次失效）即使有 pending 也不可重试
    expect(retryAvailable(followupErrorView({ status: 403 }), { followupId: 'fu-fe-1' })).toBe(false)
    expect(
      retryAvailable(followupErrorView({ status: 404, reason: 'followup_not_found' }), {
        followupId: 'fu-fe-1',
      }),
    ).toBe(false)
  })

  it('失败时登记本次请求、成功时清空；空白提交先清空再报错', () => {
    const container = source('src/components/ReportFollowup.tsx')
    expect(container).toContain('setPendingRetry(round)')
    expect(container).toContain('setPendingRetry(null)')
    // 空白分支：清空待重试请求，且不再写上一轮 ref
    const blankAt = container.indexOf("if (question === '')")
    const blankBlock = container.slice(blankAt, container.indexOf('return', blankAt))
    expect(blankBlock).toContain('setPendingRetry(null)')
    expect(container).not.toContain('lastRoundRef')
    // 重试只读本次失败请求，不做「没有就发上一轮」的兜底
    const retryAt = container.indexOf('const retry = useCallback')
    const retryBlock = container.slice(retryAt, container.indexOf('}, [pendingRetry, request])', retryAt))
    expect(retryBlock).toContain('pendingRetry === null')
    expect(retryBlock).not.toContain('lastRoundRef')
  })
})

describe('M2-2 FE-06 收口 · P2-3 候选卡前后翻页', () => {
  it('首屏只有「换一批建议」，第二屏只有「上一批建议」，候选总数不变', () => {
    const first = render({ status: 'ready', result: CANDIDATES })
    expect(first).toContain('换一批建议')
    expect(first).not.toContain('上一批建议')

    const second = render({ status: 'ready', result: CANDIDATES, candidatePage: 1 })
    expect(second).toContain('上一批建议')
    expect(second).not.toContain('换一批建议')

    const page0 = candidateScreen(CANDIDATES.candidates, 0)
    const page1 = candidateScreen(CANDIDATES.candidates, 1)
    expect(page0.items.length).toBeLessThanOrEqual(CANDIDATES_PER_SCREEN)
    expect(page1.items.length).toBeLessThanOrEqual(CANDIDATES_PER_SCREEN)
    expect(page0.hasPrev).toBe(false)
    expect(page0.hasMore).toBe(true)
    expect(page1.hasPrev).toBe(true)
    expect(page1.hasMore).toBe(false)
    // 翻页只切分展示，两页合起来正好是接口返回的全部候选，不增不减
    expect([...page0.items, ...page1.items].map((c) => c.action)).toEqual(
      CANDIDATES.candidates.map((c) => c.action),
    )
  })
})

describe('M2-2 FE-06 收口 · P2-6 状态提示 aria-live', () => {
  it('已记下 / 重复 / 连续未解决三类状态提示都带 aria-live，视觉 class 不变', () => {
    const done = render({
      status: 'ready',
      result: CANDIDATES,
      actionDone: { candidateLabel: '找人工', linkLabel: '去转人工', href: '/handoff' },
    })
    expect(done).toMatch(/<div role="status" aria-live="polite"[^>]*>[\s\S]*?已记下你要「找人工」/)

    const duplicate = render({ status: 'ready', result: DUPLICATE })
    expect(duplicate).toMatch(
      /<p role="status" aria-live="polite"[^>]*>这一轮刚才已经问过/,
    )
    expect(duplicate).toContain('text-meta text-ink-600')

    const unresolved = render({ status: 'ready', result: CANDIDATES })
    expect(unresolved).toMatch(
      /<p role="status" aria-live="polite"[^>]*>连续 2 轮没有对上/,
    )
  })
})
