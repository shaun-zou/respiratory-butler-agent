/**
 * M2-3 FE-07 生活方式 P1 页面（PG-16；FR-LIFE-01~13；AC-20a 主）。
 *
 * 验收编号追溯见 docs/m2/fe-07-ac-trace.md：本用例覆盖
 * - 因素选择/主攻与观察项、排序权重待确认的如实呈现；
 * - 周计划 ≤3 微任务、锁定任务跨版本提示、ended 只读；
 * - 三态打卡平级、断签三选项平级且不展示历史完成率对比；
 * - 提示每日 ≤1 与全局配额的说明、不声称已推送；
 * - 归因固定非因果，样本不足只展示趋势，缺失一律「暂无数据」；
 * - 页面只接 BE-07 `/api/lifestyle/*`，无新增事件名；
 * - 320 宽 / 1.5 倍字号的静态无障碍门禁。
 *
 * 不覆盖：接口判定、计划状态机、配额算法（均属 BE-07 / RE-03，本页不改写）。
 */

import { createElement } from 'react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { LifestylePanel, type LifestylePanelProps } from '@/components/LifestylePanel'
import { checkA11y } from '@/lib/acceptance/a11y'
import { factorCatalog } from '@/lib/lifestyle/library'
import { INTERRUPTION_OPTIONS, LIFESTYLE_COPY_FORBIDDEN } from '@/lib/lifestyle/copy'
import {
  type AttributionView,
  type CheckinView,
  type EngagementView,
  type FactorSelectionView,
  type PlanViewData,
  type TipResultView,
} from '@/lib/lifestyle/view'
import fixtures from '../../docs/m2/fe-07/fixtures.json'

/** 真实路由夹具（docs/m2/fe-07/build-fixtures.ts 生成）：页面展示必须与接口数值自洽 */
const FIXTURE_TREND = (fixtures.attributionTrend.body as { attribution: AttributionView }).attribution
const FIXTURE_OBSERVED = (fixtures.attributionObserved.body as { attribution: AttributionView }).attribution

function src(path: string): string {
  return readFileSync(join(process.cwd(), path), 'utf8')
}

const TODAY = '2026-12-21'

function selection(over: Partial<FactorSelectionView> = {}): FactorSelectionView {
  return {
    primaryFactor: 'weight',
    observationFactors: ['position'],
    selectionReason: '按已确认的排序，本周先做体重管理这一件。',
    parkedNote: '其他因素这周先不动。',
    factors: [
      {
        factor: 'weight',
        role: 'primary',
        signal: 'present',
        evidenceNights: 3,
        actionable: true,
        rank: null,
        selectionReason: '按已确认的排序，本周先做体重管理这一件。',
        source: 'self_report',
        doctorPriority: false,
        excludedUntil: null,
        excludedReason: null,
      },
      {
        factor: 'position',
        role: 'observation',
        signal: 'insufficient',
        evidenceNights: null,
        actionable: true,
        rank: null,
        selectionReason: '体位（侧卧）本周先观察，不单独安排主攻。',
        source: 'self_report',
        doctorPriority: false,
        excludedUntil: null,
        excludedReason: null,
      },
    ],
    ...over,
  }
}

function planView(over: Partial<PlanViewData> = {}): PlanViewData {
  return {
    plan: {
      id: 1,
      weekStart: '2026-12-21',
      status: 'active',
      statusReason: null,
      primaryFactor: 'weight',
      observationFactors: ['position'],
      selectionReason: '按已确认的排序，本周先做体重管理这一件。',
      parkedNote: '其他因素这周先不动。',
      abilityLevel: 1,
      revision: 2,
      taskCount: 2,
      adjustmentReason: '上周完成率低于 30%，本周减到一件并降低难度',
    },
    currentTasks: [
      {
        id: 11,
        taskKey: 'weight-l1',
        factor: 'weight',
        actionText: '记下今天的晚餐时间',
        abilityLevel: 1,
        estimatedMinutes: 1,
        timeAnchor: 'after_dinner',
        completionStandard: '写下当天晚餐开始时间',
        fallbackAction: '只在心里记一下大概时间',
        requiresItems: false,
        itemType: null,
        status: 'active',
        locked: false,
      },
      {
        id: 12,
        taskKey: 'position-l1',
        factor: 'position',
        actionText: '睡前把靠背垫放到背后',
        abilityLevel: 1,
        estimatedMinutes: 1,
        timeAnchor: 'before_bed',
        completionStandard: '躺下时背后有支撑',
        fallbackAction: '用枕头垫高一侧',
        requiresItems: true,
        itemType: '靠背垫',
        status: 'active',
        locked: true,
      },
    ],
    completion: {
      taskCount: 2,
      expectedTaskDays: 2,
      checkedCount: 1,
      doneCount: 1,
      alternativeCount: 0,
      notDoneCount: 0,
      completionRate: 0.5,
      elapsedDays: 1,
    },
    lockedTaskKeys: ['position-l1'],
    copy: '本周先做这一件；其他因素这周先不动。',
    lockedNote: '你手动锁定的微任务会跨版本带入，不会因自动调整而丢失。',
    ...over,
  }
}

function checkin(over: Partial<CheckinView> = {}): CheckinView {
  return {
    id: 21,
    taskId: 11,
    checkinDate: TODAY,
    status: 'done',
    note: null,
    evidenceStatus: 'no_device_data',
    feedback: '已记录。这次没有可对比的设备数据，下次有数据时再看变化。',
    ...over,
  }
}

function tipView(over: Partial<TipResultView> = {}): TipResultView {
  return {
    localDate: TODAY,
    tip: {
      taskId: 11,
      factor: 'weight',
      factorLabel: '体重管理',
      actionText: '记下今天的晚餐时间',
      timeAnchorLabel: '晚饭后',
    },
    delivered: true,
    suppressReason: null,
    copy: '晚饭后可以试一件小事：记下今天的晚餐时间，做不到也可以换成「只在心里记一下大概时间」。做到就算完成。 本条计入每日提醒总量，非安全类每日最多 2 条。',
    quota: {
      counts: { deliveredToday: 1, urgentToday: 0, sameTypeToday: 1 },
      remaining: 1,
      urgentRemaining: 1,
      intensity: 'normal',
      dailyCap: 2,
      window: null,
      localDate: TODAY,
    },
    delivery: { inApp: true, push: 'not_configured', actuallyPushed: false },
    ...over,
  }
}

function attribution(over: Partial<AttributionView> = {}): AttributionView {
  return {
    id: 31,
    factor: 'weight',
    periodStart: '2026-12-21',
    periodEnd: '2026-12-21',
    execution: {
      taskCount: 2,
      expectedTaskDays: 2,
      checkedCount: 1,
      doneCount: 1,
      alternativeCount: 0,
      notDoneCount: 0,
      completionRate: 0.5,
    },
    intermediateMetrics: null,
    resultMetrics: null,
    sampleNights: 2,
    executionWeeks: 1,
    comparable: null,
    confounders: null,
    conclusion: 'insufficient_sample',
    conclusionNote: null,
    nextAction: 'continue',
    review: null,
    notCausal: true,
    causalLabel: '观察到变化，不构成因果结论。',
    conclusionLabel: '样本不足，只展示趋势',
    sampleNote: '样本晚数不足 3 晚，只展示趋势。',
    confoundersNote: '混杂因素未评估。',
    missingFields: ['intermediateMetrics', 'resultMetrics', 'comparable', 'confounders'],
    revision: 1,
    ...over,
  }
}

function engagement(over: Partial<EngagementView> = {}): EngagementView {
  return {
    weekStart: '2026-12-21',
    planStatus: 'active',
    lastCheckinDate: '2026-12-18',
    lastActivitySource: 'checkin',
    daysWithoutCheckin: 3,
    interrupted: true,
    moduleIdle: false,
    promptKind: 'interruption',
    ackKey: 'interruption:2026-12-21:3',
    acknowledged: false,
    copy: '最近是不是太忙？要不要把计划减到一件。',
    options: INTERRUPTION_OPTIONS.map((option) => ({ ...option })),
    historicalCompletionRateShown: false,
    ...over,
  }
}

function render(over: Partial<LifestylePanelProps> = {}): string {
  const props: LifestylePanelProps = {
    loading: false,
    loadError: null,
    notice: null,
    formError: null,
    busy: false,
    atParam: null,
    today: TODAY,
    selection: selection(),
    catalog: factorCatalog() as unknown as LifestylePanelProps['catalog'],
    rankNote: null,
    choices: {},
    planView: planView(),
    checkins: [checkin()],
    engagement: null,
    taskFeedback: {},
    tip: null,
    attributions: [],
    weights: [
      { id: 41, measuredDate: '2026-12-21', weightKg: 72.4, source: 'manual', createdAt: '2026-12-21T08:00:00.000Z' },
      { id: 42, measuredDate: '2026-12-20', weightKg: null, source: 'wearable', createdAt: '2026-12-20T08:00:00.000Z' },
    ],
    weightDate: TODAY,
    weightKg: '',
    weightSource: 'manual',
    restoreRevisions: [1, 2],
    restoreTarget: 2,
    restoreError: null,
    confirmEnd: false,
    confirmRetire: null,
    adjustLevel: 1,
    adjustReason: '',
    onChoice: () => undefined,
    onSaveFactors: () => undefined,
    onGenerate: () => undefined,
    onRegenerate: () => undefined,
    onCheckin: () => undefined,
    onTaskStatus: () => undefined,
    onToggleLock: () => undefined,
    onConfirmRetire: () => undefined,
    onPlanStatus: () => undefined,
    onConfirmEnd: () => undefined,
    onAdjustLevel: () => undefined,
    onAdjustReason: () => undefined,
    onAdjust: () => undefined,
    onRestoreTarget: () => undefined,
    onRestore: () => undefined,
    onInterruption: () => undefined,
    onWeightDate: () => undefined,
    onWeightKg: () => undefined,
    onWeightSource: () => undefined,
    onSaveWeight: () => undefined,
    onTip: () => undefined,
    onRecordAttribution: () => undefined,
    onRetry: () => undefined,
    ...over,
  }
  return renderToStaticMarkup(createElement(LifestylePanel, props))
}

function visibleText(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&[a-z]+;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

describe('FE-07 · 因素选择与主攻', () => {
  it('六类因素、主攻与观察项都来自接口视图', () => {
    const html = render()
    for (const label of ['体重管理', '饮酒与镇静类药物', '体位（侧卧）', '鼻塞与过敏', '作息规律', '运动时段']) {
      expect(html).toContain(label)
    }
    expect(visibleText(html)).toContain('主攻因素 体重管理')
    expect(visibleText(html)).toContain('观察项 体位（侧卧）')
    expect(html).toContain('保存因素选择')
    expect(html).toContain('有 3 晚以上记录（自述）')
    // FR-LIFE-03：微任务库与能力分级可在页面展开查看
    expect(html).toContain('查看可选微任务（按难度）')
    expect(html).toContain('难度 1')
  })

  it('排序权重待确认时如实展示，不自行挑一个主攻', () => {
    const html = render({
      selection: selection({ primaryFactor: null, observationFactors: [], selectionReason: null }),
      planView: null,
      checkins: [],
      rankNote: '排序权重（证据强度 × 可控度 ÷ 执行成本）未由本服务计算；rank 只接受已确认结果。',
    })
    expect(html).toContain('排序权重')
    expect(visibleText(html)).toContain('主攻因素 暂无数据')
    expect(visibleText(html)).toContain('为什么先做这一件 暂无数据')
  })

  it('拒绝因素留痕在页面可见，不写成「暂未开放」', () => {
    const html = render({
      selection: selection({
        primaryFactor: null,
        observationFactors: [],
        factors: [
          {
            factor: 'alcohol_sedative',
            role: 'excluded',
            signal: null,
            evidenceNights: null,
            actionable: null,
            rank: null,
            selectionReason: '用户选择本季度先不主动提这个因素',
            source: 'self_report',
            doctorPriority: false,
            excludedUntil: '2026-12-31',
            excludedReason: '用户选择本季度先不主动提这个因素',
          },
        ],
      }),
    })
    expect(html).toContain('本季度不主动提')
    expect(html).not.toContain('暂未开放')
  })
})

describe('FE-07 · 周计划与 ended 只读', () => {
  it('周计划展示 ≤3 微任务、锁定提示与真实计数', () => {
    const html = render()
    expect(visibleText(html)).toContain('本周共 2 件微任务（上限 3 件）')
    expect(html).toContain('已锁定')
    expect(html).toContain('跨版本带入')
    expect(visibleText(html)).toContain('做到 1 次')
    expect(visibleText(html)).toContain('50% 打卡完成率')
  })

  it('ended 计划只读：不渲染打卡、暂停/移除/锁定与调整入口', () => {
    const html = render({
      planView: planView({
        plan: { ...planView().plan, status: 'ended', statusReason: '用户在本页结束计划' },
      }),
      engagement: engagement({ planStatus: 'ended', promptKind: null, ackKey: null, copy: null, options: [] }),
    })
    expect(html).toContain('计划已结束')
    expect(html).toContain('内容、任务与打卡已冻结')
    expect(html).not.toContain('>做到了</button>')
    expect(html).not.toContain('>没做到</button>')
    expect(html).not.toContain('>暂停</button>')
    expect(html).not.toContain('>移除</button>')
    expect(html).not.toContain('>锁定</button>')
    expect(html).not.toContain('保存调整')
    // ended 时断签询问不出现（服务端 copy 为 null 或计划非 active）
    expect(html).not.toContain('计划可以先减一减')
  })

  it('暂停与完成态不催打卡，但仍可回看', () => {
    const paused = render({
      planView: planView({ plan: { ...planView().plan, status: 'paused' } }),
    })
    expect(paused).toContain('计划已暂停，先不催打卡')
    expect(paused).not.toContain('>做到了</button>')

    const completed = render({
      planView: planView({ plan: { ...planView().plan, status: 'completed' } }),
    })
    expect(completed).toContain('本周计划已完成，打卡只回看')
    expect(completed).not.toContain('>做到了</button>')
  })

  it('没有主攻时只观察：零微任务不写成 0 条', () => {
    const html = render({
      selection: selection({ primaryFactor: null, observationFactors: ['position'] }),
      planView: planView({
        plan: { ...planView().plan, primaryFactor: null, taskCount: 0, observationFactors: ['position'] },
        currentTasks: [],
        completion: {
          taskCount: 0,
          expectedTaskDays: 0,
          checkedCount: 0,
          doneCount: 0,
          alternativeCount: 0,
          notDoneCount: 0,
          completionRate: null,
          elapsedDays: 1,
        },
      }),
    })
    expect(html).toContain('暂无微任务：本周只观察')
    expect(visibleText(html)).toContain('暂无数据 打卡完成率')
  })
})

describe('FE-07 · 三态打卡与断签挫败保护', () => {
  it('三态按钮平级渲染，今日记录回显与服务端反馈', () => {
    const html = render()
    expect(html).toContain('>做到了</button>')
    expect(html).toContain('>没做到</button>')
    expect(html).toContain('>换了个做法</button>')
    expect(html).toContain('aria-pressed="true"')
    expect(visibleText(html)).toContain('今天的记录：做到了')
    expect(html).toContain('这次没有可对比的设备数据')
  })

  it('断签三选项平级，不展示历史完成率对比、不指责', () => {
    const html = render({ planView: null, engagement: engagement(), checkins: [] })
    expect(html).toContain('计划可以先减一减')
    expect(html).toContain('最近是不是太忙？要不要把计划减到一件。')
    for (const option of INTERRUPTION_OPTIONS) {
      expect(html).toContain(option.label)
    }
    expect(html).toContain('不比较历史完成率')
    expect(html).not.toContain('完成率：')
    expect(html).not.toContain('上周完成率')
    for (const word of ['连续中断', '失败', '又没做', '坚持']) {
      expect(html).not.toContain(word)
    }
  })
})

describe('FE-07 · 提示每日 ≤1 且不声称已推送', () => {
  it('提示结果说明每日 ≤1、计入全局配额、只在应用内显示', () => {
    const html = render({ tip: tipView() })
    expect(html).toContain('应用内提示')
    expect(html).toContain('每天最多 1 条')
    expect(html).toContain('计入每日非安全类提醒总量')
    expect(html).toContain('不是额外加一条')
    expect(html).toContain('只在应用内显示')
    expect(html).toContain('not_configured')
    expect(html).not.toContain('已推送')
    expect(html).not.toContain('推送成功')
  })

  it('当日已提示时显示未下发原因，不重复暗示还能再发一条', () => {
    const html = render({
      tip: tipView({
        delivered: false,
        suppressReason: 'lifestyle_daily_cap',
        copy: '今天已经有生活方式提示了，明天再按计划看看。',
        quota: { ...tipView().quota!, remaining: 1 },
      }),
    })
    expect(visibleText(html)).toContain('本次未下发（今天已有生活方式提示）')
    expect(visibleText(html)).toContain('1 条（已含本条）')
  })

  it('配额缺失显示「暂无数据」，不写 0', () => {
    const html = render({
      tip: tipView({
        quota: {
          counts: { deliveredToday: null, urgentToday: null, sameTypeToday: null },
          remaining: null,
          urgentRemaining: null,
          intensity: 'normal',
          dailyCap: 2,
          window: null,
          localDate: null,
        },
      }),
    })
    expect(visibleText(html)).toContain('今日非安全类提醒还剩：暂无数据')
    expect(visibleText(html)).not.toContain('还剩：0')
  })
})

describe('FE-07 · 归因固定非因果与样本不足', () => {
  it('样本不足只展示趋势，固定标注不构成因果结论', () => {
    const html = render({ attributions: [attribution()] })
    expect(html).toContain('样本不足，只展示趋势')
    expect(html).toContain('样本不足，只展示趋势；不构成因果结论。')
    expect(visibleText(html)).not.toContain('观察到变化，不构成因果结论。')
    expect(html).toContain('样本晚数不足 3 晚，只展示趋势')
    expect(html).not.toContain('因为')
    expect(html).not.toContain('导致')
  })

  it('观察到变化时仍固定非因果，并展示样本晚数', () => {
    const html = render({
      attributions: [
        attribution({
          sampleNights: 4,
          conclusion: 'observed',
          conclusionLabel: '观察到变化',
          sampleNote: '样本 4 晚。',
          intermediateMetrics: { sideSleepRatio: 0.62 },
          resultMetrics: { ahi: 3.2 },
          missingFields: [],
        }),
      ],
    })
    expect(html).toContain('观察到变化')
    expect(html).toContain('观察到变化，不构成因果结论。')
    expect(visibleText(html)).toContain('样本晚数：4 晚')
    expect(visibleText(html)).toContain('侧卧占比：0.62')
    expect(visibleText(html)).toContain('AHI：3.2')
  })

  it('未观察到变化时也固定非因果', () => {
    const html = render({
      attributions: [
        attribution({
          sampleNights: 4,
          conclusion: 'not_observed',
          conclusionLabel: '未观察到变化',
          sampleNote: '样本 4 晚。',
          missingFields: [],
        }),
      ],
    })
    expect(html).toContain('未观察到变化')
    expect(html).toContain('未观察到变化，不构成因果结论。')
  })

  it('缺失字段显示「暂无数据」，不补 0', () => {
    const html = render({
      attributions: [
        attribution({
          sampleNights: null,
          sampleNote: '样本晚数缺失，不判断效果。',
          execution: null,
          missingFields: ['execution', 'sampleNights', 'resultMetrics'],
        }),
      ],
    })
    expect(visibleText(html)).toContain('样本晚数：暂无数据')
    expect(html).toContain('执行段')
    expect(html).toContain('暂无数据')
    expect(visibleText(html)).not.toContain('样本晚数：0')
  })

  it('无归因记录时给空态与出口，不编造效果', () => {
    const html = render({ attributions: [] })
    expect(html).toContain('还没有归因记录')
    expect(html).toContain('样本不足时只展示趋势')
    expect(html).toContain('记录本期趋势（不判断效果）')
  })

  it('与真实接口夹具自洽：趋势缺失样本、展示夹具样本 4 晚', () => {
    const html = render({ attributions: [FIXTURE_TREND, FIXTURE_OBSERVED] })
    expect(FIXTURE_TREND.sampleNights).toBeNull()
    expect(FIXTURE_TREND.conclusion).toBe('insufficient_sample')
    expect(FIXTURE_OBSERVED.sampleNights).toBe(4)
    expect(FIXTURE_OBSERVED.conclusion).toBe('observed')
    expect(visibleText(html)).toContain('样本晚数：暂无数据')
    expect(visibleText(html)).toContain('样本晚数：4 晚')
    expect(visibleText(html)).toContain('AHI：3.2')
    expect(html).toContain('不构成因果结论')
  })
})

describe('FE-07 · 空态、错误态与缺失口径', () => {
  it('没有周计划时给空态与生成入口', () => {
    const html = render({ planView: null, checkins: [], engagement: null })
    expect(html).toContain('还没有本周计划')
    expect(html).toContain('生成本周计划')
  })

  it('加载出错给降级态与重试，不显示半截结论', () => {
    const html = render({
      loadError: '这次没加载出来，可以稍后再试。',
      selection: null,
      planView: null,
    })
    expect(html).toContain('这次没加载出来')
    expect(html).toContain('重试')
    expect(html).not.toContain('本周先做什么')
  })

  it('难度/用时/完成率缺失显示「暂无数据」，不写 0', () => {
    const view = planView({
      plan: { ...planView().plan, abilityLevel: null },
      currentTasks: [
        {
          ...planView().currentTasks[0]!,
          abilityLevel: null,
          estimatedMinutes: null,
          completionStandard: null,
          fallbackAction: null,
          requiresItems: null,
        },
      ],
      completion: {
        taskCount: 1,
        expectedTaskDays: null,
        checkedCount: 0,
        doneCount: 0,
        alternativeCount: 0,
        notDoneCount: 0,
        completionRate: null,
        elapsedDays: null,
      },
    })
    const html = render({ planView: view })
    expect(visibleText(html)).toContain('难度 暂无数据')
    expect(visibleText(html)).toContain('预计用时 暂无数据')
    expect(html).toContain('打卡完成率</p>')
    expect(html).toContain('暂无数据')
    expect(html).not.toContain('0 分钟')
  })
})

describe('FE-07 · 体重记录（FR-LIFE-09）', () => {
  it('手动与设备同步分开显示；缺失体重显示「暂无数据」，不写 0', () => {
    const html = render()
    expect(html).toContain('体重记录')
    expect(html).toContain('手动录入')
    expect(html).toContain('设备同步')
    expect(html).toContain('72.4 kg')
    expect(html).toContain('暂无数据')
    expect(html).not.toContain('0.0 kg')
    expect(html).toContain('data-testid="fe07-weight-series"')
  })

  it('提供测量日、数值、来源与保存入口；无记录时空态明确', () => {
    const html = render({ weights: [] })
    expect(html).toContain('data-testid="fe07-weight-date"')
    expect(html).toContain('data-testid="fe07-weight-kg"')
    expect(html).toContain('data-testid="fe07-save-weight"')
    expect(html).toContain('暂无数据：还没有体重记录。')
  })
})

describe('FE-07 · 版本恢复（FR-LIFE-12）', () => {
  it('active 计划展示可恢复版本与「恢复上一版」入口', () => {
    const html = render()
    expect(html).toContain('版本恢复')
    expect(html).toContain('恢复上一版')
    expect(html).toContain('第 1 版')
    expect(html).toContain('第 2 版')
    expect(html).toContain('data-testid="fe07-restore"')
  })

  it('ended 计划只读，不渲染恢复入口；失败提示可重试且说明计划未改变', () => {
    const ended = render({
      planView: planView({ plan: { ...planView().plan, status: 'ended' } }),
      engagement: engagement({ planStatus: 'ended', promptKind: null, ackKey: null, copy: null, options: [] }),
    })
    expect(ended).not.toContain('版本恢复')
    expect(ended).not.toContain('data-testid="fe07-restore"')

    const failed = render({ restoreError: '目标版本不存在。 可重试，当前计划未改变。' })
    expect(failed).toContain('可重试，当前计划未改变')
  })
})

describe('FE-07 · 断签确认与期末恢复询问（FR-LIFE-06）', () => {
  it('断签卡展示服务端三项，含「只做一次 / 暂停一周」', () => {
    const html = render({ planView: null, engagement: engagement(), checkins: [] })
    expect(html).toContain('计划可以先减一减')
    expect(html).toContain('这次先不做')
    expect(html).toContain('暂停一周')
    expect(html).toContain('换个更小的任务')
    expect(html).toContain('data-prompt-kind="interruption"')
  })

  it('暂停到期只展示一次恢复询问；确认后不再渲染', () => {
    const pausePrompt = render({
      planView: planView({ plan: { ...planView().plan, status: 'paused' } }),
      engagement: engagement({
        planStatus: 'paused',
        promptKind: 'pause_resume',
        ackKey: 'pause_resume:2026-12-21:1',
        copy: '计划暂停到本周末了，要不要恢复？',
        options: [
          { key: 'resume_plan', label: '恢复计划' },
          { key: 'keep_paused', label: '再暂停一周' },
        ],
      }),
    })
    expect(pausePrompt).toContain('要不要恢复计划')
    expect(pausePrompt).toContain('恢复计划')
    expect(pausePrompt).toContain('再暂停一周')
    expect(pausePrompt).toContain('只问这一次，确认后本周不再重复')
    expect(pausePrompt).toContain('data-prompt-kind="pause_resume"')

    const acknowledged = render({
      planView: planView({ plan: { ...planView().plan, status: 'paused' } }),
      engagement: engagement({ planStatus: 'paused', promptKind: 'pause_resume', acknowledged: true, copy: null, options: [] }),
    })
    expect(acknowledged).not.toContain('要不要恢复计划')
  })
})

describe('FE-07 · 原生 select 不截断与提示推送口径', () => {
  it('页面不使用原生 select，因素记录情况用可换行的单选组', () => {
    const html = render({ choices: { weight: 'sufficient' } })
    expect(html).not.toContain('<select')
    expect(html).toContain('role="radiogroup"')
    expect(html).toContain('role="radio"')
    expect(html).toContain('记录情况（自述）：有 3 晚以上记录（自述）')
  })

  it('被抑制提示的推送说明固定为 not_configured', () => {
    const html = render({
      tip: tipView({
        delivered: false,
        suppressReason: 'lifestyle_daily_cap',
        delivery: null,
        quota: null,
      }),
    })
    expect(html).toContain('not_configured')
    expect(html).not.toContain('推送通道：暂无数据')
  })
})

describe('FE-07 · 页面接线与无障碍静态门禁', () => {
  const page = src('src/app/lifestyle/page.tsx')
  const panel = src('src/components/LifestylePanel.tsx')

  it('只接 BE-07 七类接口，无新增事件名', () => {
    for (const endpoint of [
      '/api/lifestyle/factors',
      '/api/lifestyle/plans',
      '/api/lifestyle/tasks',
      '/api/lifestyle/checkins',
      '/api/lifestyle/tips',
      '/api/lifestyle/attributions',
      '/api/lifestyle/weights',
    ]) {
      expect(page).toContain(endpoint)
    }
    const apiRefs = [...page.matchAll(/['"`](\/api\/[^'"`]+)['"`]/g)].map((match) => match[1]!)
    expect(apiRefs.length).toBeGreaterThan(0)
    for (const ref of apiRefs) {
      expect(ref.startsWith('/api/lifestyle/')).toBe(true)
    }
    expect(page).not.toMatch(/\btrack\s*\(/)
    expect(page).not.toContain('sendBeacon')
    expect(panel).not.toContain('fetch(')
  })

  it('恢复与确认走既有 action，失败保留可重试状态', () => {
    expect(page).toContain("action: 'restore'")
    expect(page).toContain('targetRevision')
    expect(page).toContain("action: 'ack'")
    expect(page).toContain("acknowledge('interruption_skip'")
    expect(page).toContain("acknowledge('pause_resume'")
    expect(page).toContain('可重试，当前计划未改变')
  })

  it('320 宽 + 1.5 倍字号：无固定宽度、无截断、可换行', () => {
    for (const text of [page, panel]) {
      expect(text).not.toMatch(/\b(?:w|min-w|max-w)-\[\d+px\]/)
      expect(text).not.toContain('whitespace-nowrap')
      expect(text).not.toContain('truncate')
      expect(text).not.toContain('min-h-screen')
    }
    expect(panel).toContain('min-w-0')
    expect(panel).toContain('break-words')
    expect(panel).toContain('flex-wrap')
  })

  it('触控 ≥44pt、active 与 focus-visible 门禁通过', () => {
    expect(panel).toContain('min-h-touch')
    expect(panel).toContain('active:bg-surface-2')
    const result = checkA11y()
    expect(result.passed).toBe(true)
    expect(result.problems.filter((p) => p.includes('lifestyle') || p.includes('Lifestyle'))).toHaveLength(0)
  })

  it('可见文案不做疗效承诺、不做诊断因果、不指责断签', () => {
    const text = visibleText(
      render({
        engagement: engagement(),
        tip: tipView(),
        attributions: [attribution(), attribution({ id: 32, conclusion: 'observed', conclusionLabel: '观察到变化', sampleNights: 4 })],
      }),
    )
    // 「不替代治疗参数」属于因素行为边界的否定表述，不算疗效承诺；其余禁用词一律不出现。
    const pageForbidden = LIFESTYLE_COPY_FORBIDDEN.filter((word) => word !== '替代治疗')
    for (const word of pageForbidden) {
      expect(text, `页面文案含禁用词「${word}」`).not.toContain(word)
    }
    for (const match of text.matchAll(/替代治疗/g)) {
      expect(text.slice(Math.max(0, (match.index ?? 0) - 1), match.index)).toBe('不')
    }
    expect(text).toContain('不构成因果结论')
  })
})
