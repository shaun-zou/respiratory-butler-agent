/**
 * FE-07 生活方式 P1 页面展示层（PG-16；FR-LIFE-01~13；AC-20a 主）。
 *
 * 页面把「因素选择/主攻 → 周计划（≤3 微任务）→ 三态打卡 → 体重记录 → 提示 → 归因」串成一条链路：
 * - 因素选择只记录用户自述与选择，不读取设备数据、不计算排序权重；
 * - 周计划、打卡、提示、归因、体重全部来自 BE-07 `/api/lifestyle/*`，本组件不重算判定；
 * - `ended` 计划只读：不渲染打卡、任务变更、计划调整与恢复入口；
 * - 锁定任务显式标识「会跨版本带入」；
 * - 断签三选项平级、不指责，不展示历史完成率对比；确认后本 revision 不再询问；
 * - 归因固定「观察到/未观察到 + 不构成因果结论」，样本不足只展示趋势；
 * - 缺失一律「暂无数据」，不显示 0。
 *
 * 本组件由客户端页面容器引入，不自行取数；不承诺疗效、不做诊断、不做跨用户比较、
 * 不新增推送、不新增事件名。
 */

import { AppBar, AppBarAction } from '@/components/AppBar'
import { Disclaimer } from '@/components/Disclaimer'
import { PlaceholderBadge } from '@/components/PlaceholderBadge'
import { StateBlock } from '@/components/StateBlock'
import { disclaimerText } from '@/lib/guard/disclaimers'
import { LIFESTYLE_GENERAL_NOTE, timeAnchorLabel } from '@/lib/lifestyle/copy'
import {
  CHECKIN_STATUS_LABELS,
  FACTOR_CHOICES,
  FACTOR_ORDER,
  NO_DATA,
  PLAN_STATUS_LABELS,
  SAMPLE_SHORT_NOTE,
  TASK_STATUS_LABELS,
  WEIGHT_SOURCES,
  WEIGHT_SOURCE_LABELS,
  atDisplayLabel,
  attributionCausalLabel,
  checkinButtons,
  comparableLabel,
  conclusionLabel,
  dateRangeLabel,
  evidenceNightsLabel,
  executionNumber,
  factorLabel,
  factorLabels,
  latestAttributions,
  levelLabel,
  metricEntries,
  missingFieldLabel,
  minutesLabel,
  nextActionLabel,
  percentLabel,
  sampleNightsLabel,
  tipReasonLabel,
  todayCheckin,
  weekRangeLabel,
  weightKgLabel,
  weightSeriesDesc,
  type AttributionView,
  type CheckinView,
  type EngagementView,
  type FactorCatalogItemView,
  type FactorChoiceKey,
  type FactorSelectionView,
  type PlanViewData,
  type TaskView,
  type TipResultView,
  type WeightSeriesView,
} from '@/lib/lifestyle/view'
import type {
  LifestyleCheckinStatus,
  LifestyleTaskStatus,
  LifestyleWeightSource,
} from '@/lib/db/schema'

const BTN_PRIMARY =
  'inline-flex min-h-touch items-center justify-center rounded-control bg-brand-700 px-4 text-body-sm font-medium text-white transition-colors duration-[120ms] active:bg-brand-800 disabled:opacity-50'
const BTN_SECONDARY =
  'inline-flex min-h-touch items-center justify-center rounded-control border border-line-strong px-4 text-body-sm text-ink-700 transition-colors duration-[120ms] active:bg-surface-2 disabled:opacity-50'
const BTN_SMALL =
  'inline-flex min-h-touch items-center justify-center rounded-control border border-line-strong px-3 text-body-sm text-ink-700 transition-colors duration-[120ms] active:bg-surface-2 disabled:opacity-50'
const BTN_TRI =
  'inline-flex min-h-touch flex-1 items-center justify-center rounded-control border border-line-strong px-3 text-body-sm text-ink-700 transition-colors duration-[120ms] active:bg-surface-2'

export interface LifestylePanelProps {
  loading: boolean
  loadError: string | null
  notice: string | null
  formError: string | null
  busy: boolean
  atParam: string | null
  today: string
  selection: FactorSelectionView | null
  catalog: FactorCatalogItemView[]
  rankNote: string | null
  choices: Record<string, FactorChoiceKey>
  planView: PlanViewData | null
  checkins: CheckinView[]
  engagement: EngagementView | null
  taskFeedback: Record<number, string>
  tip: TipResultView | null
  attributions: AttributionView[]
  weights: WeightSeriesView[]
  weightDate: string
  weightKg: string
  weightSource: LifestyleWeightSource
  restoreRevisions: number[]
  restoreTarget: number | null
  restoreError: string | null
  confirmEnd: boolean
  confirmRetire: number | null
  adjustLevel: number
  adjustReason: string
  onChoice: (factor: string, choice: FactorChoiceKey) => void
  onSaveFactors: () => void
  onGenerate: () => void
  onRegenerate: () => void
  onCheckin: (taskId: number, status: LifestyleCheckinStatus) => void
  onTaskStatus: (taskId: number, status: LifestyleTaskStatus) => void
  onToggleLock: (task: TaskView) => void
  onConfirmRetire: (taskId: number | null) => void
  onPlanStatus: (status: 'active' | 'paused' | 'completed' | 'ended') => void
  onConfirmEnd: (open: boolean) => void
  onAdjustLevel: (level: number) => void
  onAdjustReason: (text: string) => void
  onAdjust: () => void
  onRestoreTarget: (revision: number) => void
  onRestore: () => void
  onInterruption: (option: string) => void
  onWeightDate: (value: string) => void
  onWeightKg: (value: string) => void
  onWeightSource: (value: LifestyleWeightSource) => void
  onSaveWeight: () => void
  onTip: () => void
  onRecordAttribution: () => void
  onRetry: () => void
}

function Tag({ text, tone = 'neutral' }: { text: string; tone?: 'neutral' | 'good' | 'watch' | 'brand' }) {
  const tones: Record<string, string> = {
    neutral: 'bg-surface-2 text-ink-700',
    good: 'bg-good-50 text-good-700',
    watch: 'bg-watch-50 text-watch-700',
    brand: 'bg-brand-50 text-brand-800',
  }
  return <span className={`break-words rounded-full px-2 py-1 text-meta ${tones[tone]}`}>{text}</span>
}

export function LifestylePanel(props: LifestylePanelProps) {
  const {
    loading,
    loadError,
    notice,
    formError,
    busy,
    atParam,
    today,
    selection,
    catalog,
    rankNote,
    choices,
    planView,
    checkins,
    engagement,
    taskFeedback,
    tip,
    attributions,
    weights,
    weightDate,
    weightKg,
    weightSource,
    restoreRevisions,
    restoreTarget,
    restoreError,
    confirmEnd,
    confirmRetire,
    adjustLevel,
    adjustReason,
    onChoice,
    onSaveFactors,
    onGenerate,
    onRegenerate,
    onCheckin,
    onTaskStatus,
    onToggleLock,
    onConfirmRetire,
    onPlanStatus,
    onConfirmEnd,
    onAdjustLevel,
    onAdjustReason,
    onAdjust,
    onRestoreTarget,
    onRestore,
    onInterruption,
    onWeightDate,
    onWeightKg,
    onWeightSource,
    onSaveWeight,
    onTip,
    onRecordAttribution,
    onRetry,
  } = props

  const plan = planView?.plan ?? null
  const ended = plan?.status === 'ended'
  const completed = plan?.status === 'completed'
  const paused = plan?.status === 'paused'
  const editable = plan !== null && !ended && !completed
  const primary = selection?.primaryFactor ?? plan?.primaryFactor ?? null
  const planPrimary = plan?.primaryFactor ?? null
  const showInterrupt =
    engagement !== null &&
    engagement.promptKind !== null &&
    typeof engagement.copy === 'string' &&
    engagement.copy.length > 0 &&
    engagement.acknowledged === false
  const isPauseResumePrompt = engagement?.promptKind === 'pause_resume'

  return (
    <main className="mx-auto flex min-h-dvh w-full min-w-0 max-w-md flex-col gap-4 px-4 py-6" data-testid="fe07-page">
      <AppBar
        title="生活方式"
        badge={<PlaceholderBadge />}
        backHref="/"
        backLabel="首页"
        right={
          <AppBarAction href="/handoff" label="转人工">
            转人工
          </AppBarAction>
        }
      />

      {atParam ? (
        <p
          className="rounded-card border border-line bg-canvas p-2 break-words text-meta text-ink-600"
          data-testid="fe07-at-mode"
        >
          证据模式：操作与判定时刻固定为 {atDisplayLabel(atParam)}
          （只把时间参数传给真实接口，不改变规则与判定）。
        </p>
      ) : null}

      <p className="break-words text-meta text-ink-600">
        {LIFESTYLE_GENERAL_NOTE} 只做行为提示与打卡记录，不承诺改善指标；不做诊断，也不做跨用户比较。
      </p>

      <div aria-live="polite" className="space-y-2">
        {notice ? (
          <p className="rounded-card border border-good-700/30 bg-good-50 p-3 break-words text-body-sm text-good-700">
            {notice}
          </p>
        ) : null}
        {formError ? (
          <p className="rounded-card border border-watch-700/40 bg-watch-50 p-3 break-words text-body-sm text-watch-700">
            {formError}
          </p>
        ) : null}
      </div>

      {loadError ? (
        <>
          <StateBlock
            kind="degraded"
            text={loadError}
            action={{ label: '重试', onClick: onRetry }}
            secondaryAction={{ label: '返回首页', href: '/' }}
          />
          <p className="break-words text-meta text-ink-600">
            页面只读取生活方式接口；接口没返回的数据一律显示「暂无数据」，不补 0。
          </p>
        </>
      ) : null}

      {loading && !loadError && !selection ? (
        <div className="space-y-2" aria-busy="true">
          <div className="h-24 animate-pulse rounded-card bg-surface-2" />
          <div className="h-24 animate-pulse rounded-card bg-surface-2" />
          <div className="h-24 animate-pulse rounded-card bg-surface-2" />
        </div>
      ) : null}

      {!loadError && selection ? (
        <>
          {showInterrupt ? (
            <section
              className="rounded-card border border-brand-600/30 bg-brand-50 p-4"
              data-testid="fe07-interrupt"
              data-prompt-kind={engagement?.promptKind ?? ''}
              aria-labelledby="fe07-interrupt-title"
            >
              <h2 id="fe07-interrupt-title" className="text-heading text-ink-900">
                {isPauseResumePrompt ? '要不要恢复计划' : '计划可以先减一减'}
              </h2>
              <p className="mt-2 break-words text-body-sm text-ink-900">{engagement?.copy}</p>
              <p className="mt-1 break-words text-meta text-ink-600">
                {isPauseResumePrompt
                  ? '只问这一次，确认后本周不再重复；恢复或继续暂停都由你决定。'
                  : '只问这一件，不比较历史完成率，也不评价之前做得怎么样。'}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                {(engagement?.options ?? []).map((option) => (
                  <button
                    key={option.key}
                    type="button"
                    className={BTN_SECONDARY}
                    disabled={busy}
                    onClick={() => onInterruption(option.key)}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </section>
          ) : null}

          <section
            className="rounded-card border border-line bg-surface p-4"
            aria-labelledby="fe07-factor-title"
            data-testid="fe07-factor"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <h2 id="fe07-factor-title" className="text-heading text-ink-900">
                本周先做什么
              </h2>
              <Tag text={ended ? '当前计划已结束' : '因素与主攻'} tone={ended ? 'watch' : 'brand'} />
            </div>

            <dl className="mt-3 grid gap-2 text-body-sm">
              <div className="min-w-0">
                <dt className="text-meta text-ink-600">主攻因素</dt>
                <dd className="break-words text-ink-900">{factorLabel(primary)}</dd>
              </div>
              <div className="min-w-0">
                <dt className="text-meta text-ink-600">观察项</dt>
                <dd className="break-words text-ink-900">
                  {factorLabels(selection.observationFactors)}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-meta text-ink-600">为什么先做这一件</dt>
                <dd className="break-words text-ink-900">{selection.selectionReason ?? NO_DATA}</dd>
              </div>
              <div className="min-w-0">
                <dt className="text-meta text-ink-600">其他因素</dt>
                <dd className="break-words text-ink-900">{selection.parkedNote ?? NO_DATA}</dd>
              </div>
            </dl>

            {rankNote ? (
              <p className="mt-3 rounded-card border border-watch-700/40 bg-watch-50 p-2 break-words text-meta text-watch-700">
                {rankNote}
              </p>
            ) : null}

            <p className="mt-3 break-words text-meta text-ink-600">
              下面只记录你自己的选择与记录情况，不读取设备数据。有 3 晚以上记录才可能成为主攻；
              多个都够时本页不自行排序，会先保留观察并说明排序待确认。
            </p>

            <ul className="mt-3 space-y-3">
              {FACTOR_ORDER.map((factor) => {
                const item = catalog.find((entry) => entry.factor === factor)
                const choice = choices[factor] ?? 'ignore'
                const row = selection.factors.find((entry) => entry.factor === factor)
                const selectedChoice =
                  FACTOR_CHOICES.find((option) => option.key === choice) ?? FACTOR_CHOICES[0]!
                return (
                  <li key={factor} className="rounded-card border border-line bg-canvas p-3">
                    <div className="flex flex-col gap-1">
                      <p className="break-words text-body-sm font-medium text-ink-900">
                        {item?.label ?? factorLabel(factor)}
                      </p>
                      <p className="break-words text-meta text-ink-600">
                        当前：{row ? roleLabel(row.role) : NO_DATA}
                      </p>
                    </div>

                    <details className="mt-2">
                      <summary
                        className="flex min-h-touch cursor-pointer items-center break-words text-meta text-ink-700 transition-colors duration-[120ms] active:bg-surface-2"
                        data-testid={`fe07-factor-${factor}`}
                      >
                        记录情况（自述）：{selectedChoice.label}
                      </summary>
                      <div
                        className="mt-1 space-y-1"
                        role="radiogroup"
                        aria-label={`${item?.label ?? factorLabel(factor)}的记录情况`}
                      >
                        {FACTOR_CHOICES.map((option) => (
                          <button
                            key={option.key}
                            type="button"
                            role="radio"
                            aria-checked={choice === option.key}
                            disabled={busy}
                            data-testid={`fe07-factor-${factor}-${option.key}`}
                            className={`flex min-h-touch w-full min-w-0 flex-col items-start rounded-control border px-3 py-2 text-left transition-colors duration-[120ms] active:bg-surface-2 ${
                              choice === option.key
                                ? 'border-brand-700 bg-brand-50'
                                : 'border-line-strong bg-surface'
                            }`}
                            onClick={() => onChoice(factor, option.key)}
                          >
                            <span className="break-words text-body-sm font-medium text-ink-900">
                              {option.label}
                            </span>
                            <span className="break-words text-meta text-ink-600">{option.hint}</span>
                          </button>
                        ))}
                      </div>
                    </details>
                    <p className="mt-1 break-words text-meta text-ink-600">
                      {FACTOR_CHOICES.find((option) => option.key === choice)?.hint}
                    </p>

                    <p className="mt-1 break-words text-meta text-ink-600">
                      有效晚数：{evidenceNightsLabel(row?.evidenceNights ?? null)}
                      {row?.selectionReason ? ` · ${row.selectionReason}` : ''}
                    </p>

                    {item ? (
                      <details className="mt-2">
                        <summary className="flex min-h-touch cursor-pointer items-center break-words text-meta text-ink-700 transition-colors duration-[120ms] active:bg-surface-2">
                          查看这个因素的行为边界
                        </summary>
                        <ul className="mt-1 space-y-1">
                          {item.boundaries.map((boundary) => (
                            <li key={boundary} className="break-words text-meta text-ink-600">
                              · {boundary}
                            </li>
                          ))}
                        </ul>
                      </details>
                    ) : null}

                    {item && item.levels.length > 0 ? (
                      <details className="mt-1">
                        <summary className="flex min-h-touch cursor-pointer items-center break-words text-meta text-ink-700 transition-colors duration-[120ms] active:bg-surface-2">
                          查看可选微任务（按难度）
                        </summary>
                        <ul className="mt-1 space-y-1">
                          {item.levels.map((level) => (
                            <li key={level.taskKey} className="break-words text-meta text-ink-600">
                              · 难度 {level.abilityLevel}：{level.actionText}（{level.estimatedMinutes} 分钟 ·{' '}
                              {timeAnchorLabel(level.timeAnchor)}
                              {level.requiresItems ? ` · 需要${level.itemType ?? '额外物品'}` : ''}）
                            </li>
                          ))}
                        </ul>
                      </details>
                    ) : null}
                  </li>
                )
              })}
            </ul>

            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                className={BTN_PRIMARY}
                disabled={busy}
                data-testid="fe07-save-factors"
                onClick={onSaveFactors}
              >
                保存因素选择
              </button>
            </div>
            {ended ? (
              <p className="mt-2 break-words text-meta text-ink-600">
                当前周计划已结束；因素选择仍可保存，留给下一周使用（本页暂不新建下一周计划）。
              </p>
            ) : null}
          </section>

          <section
            className="rounded-card border border-line bg-surface p-4"
            aria-labelledby="fe07-plan-title"
            data-testid="fe07-plan"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <h2 id="fe07-plan-title" className="text-heading text-ink-900">
                本周计划
              </h2>
              {plan ? (
                <Tag
                  text={PLAN_STATUS_LABELS[plan.status]}
                  tone={ended ? 'watch' : plan.status === 'active' ? 'good' : 'neutral'}
                />
              ) : null}
            </div>

            {!plan ? (
              <StateBlock
                kind="empty"
                title="还没有本周计划"
                text="先保存因素选择，再按服务端规则生成本周计划；最多 3 件微任务。"
                action={{ label: '生成本周计划', onClick: onGenerate }}
              />
            ) : (              <>
                <p className="mt-2 break-words text-body-sm text-ink-900">
                  {weekRangeLabel(plan.weekStart)} · 第 {plan.revision} 版 · 难度 {levelLabel(plan.abilityLevel)}
                </p>
                <p className="break-words text-meta text-ink-600">
                  本周共 {plan.taskCount} 件微任务（上限 3 件） · 主攻 {factorLabel(plan.primaryFactor)} ·
                  观察 {factorLabels(plan.observationFactors)}
                </p>
                {!ended && planView?.copy ? (
                  <p className="mt-1 break-words text-body-sm text-ink-700">{planView.copy}</p>
                ) : null}
                {plan.statusReason ? (
                  <p className="break-words text-meta text-ink-600">状态说明：{plan.statusReason}</p>
                ) : null}
                {plan.adjustmentReason ? (
                  <p className="break-words text-meta text-ink-600">本次调整原因：{plan.adjustmentReason}</p>
                ) : null}

                {ended ? (
                  <p
                    className="mt-3 rounded-card border border-watch-700/40 bg-watch-50 p-3 break-words text-body-sm text-watch-700"
                    data-testid="fe07-ended-banner"
                  >
                    计划已结束：内容、任务与打卡已冻结，只能回看。需要继续时请另起一周计划（本页暂不新建）。
                  </p>
                ) : null}

                <div className="mt-3 grid grid-cols-[repeat(auto-fit,minmax(6rem,1fr))] gap-2">
                  <div className="min-w-0">
                    <p className="text-title tabular-nums text-ink-900">
                      {percentLabel(planView?.completion.completionRate ?? null)}
                    </p>
                    <p className="text-meta text-ink-600">打卡完成率</p>
                  </div>
                  <div className="min-w-0">
                    <p className="text-title tabular-nums text-ink-900">
                      {planView?.completion.checkedCount ?? NO_DATA}
                    </p>
                    <p className="text-meta text-ink-600">已打卡次数</p>
                  </div>
                  <div className="min-w-0">
                    <p className="text-title tabular-nums text-ink-900">
                      {planView?.completion.expectedTaskDays ?? NO_DATA}
                    </p>
                    <p className="text-meta text-ink-600">应打卡次数</p>
                  </div>
                </div>

                {planView ? (
                  <p className="mt-1 break-words text-meta text-ink-600">
                    做到 {planView.completion.doneCount} 次 · 换做法 {planView.completion.alternativeCount} 次 ·
                    没做到 {planView.completion.notDoneCount} 次
                  </p>
                ) : null}

                <h3 className="mt-4 text-body-sm font-semibold text-ink-900">微任务（最多 3 件）</h3>
                {planView && planView.currentTasks.length === 0 ? (
                  <p className="mt-1 break-words text-body-sm text-ink-700">
                    暂无微任务：本周只观察，不安排任务；不下主攻结论。
                  </p>
                ) : null}
                <ul className="mt-2 space-y-2">
                  {(planView?.currentTasks ?? []).map((task) => {
                    const todayRow = todayCheckin(checkins, task.id, today)
                    const feedback = taskFeedback[task.id] ?? todayRow?.feedback ?? null
                    const canCheckin = plan.status === 'active' && task.status === 'active'
                    return (
                      <li key={task.id} className="rounded-card border border-line bg-canvas p-3" data-testid={`fe07-task-${task.taskKey}`}>
                        <div className="flex flex-col gap-1">
                          <p className="break-words text-body-sm font-medium text-ink-900">
                            {factorLabel(task.factor)} · {task.actionText}
                          </p>
                          <div className="flex flex-wrap gap-1">
                            {task.locked ? <Tag text="已锁定" tone="brand" /> : null}
                            {task.status !== 'active' ? (
                              <Tag
                                text={TASK_STATUS_LABELS[task.status]}
                                tone="watch"
                              />
                            ) : null}
                          </div>
                        </div>

                        {task.locked ? (
                          <p className="mt-1 break-words text-meta text-ink-600">
                            你锁定了这件：调整计划时会跨版本带入，不会被自动换掉。
                          </p>
                        ) : null}

                        <dl className="mt-2 grid gap-1 text-meta text-ink-600">
                          <div className="flex flex-wrap gap-x-2">
                            <dt>难度</dt>
                            <dd className="break-words text-ink-700">{levelLabel(task.abilityLevel)}</dd>
                          </div>
                          <div className="flex flex-wrap gap-x-2">
                            <dt>预计用时</dt>
                            <dd className="break-words text-ink-700">{minutesLabel(task.estimatedMinutes)}</dd>
                          </div>
                          <div className="flex flex-wrap gap-x-2">
                            <dt>完成标准</dt>
                            <dd className="break-words text-ink-700">{task.completionStandard ?? NO_DATA}</dd>
                          </div>
                          <div className="flex flex-wrap gap-x-2">
                            <dt>做不到时</dt>
                            <dd className="break-words text-ink-700">{task.fallbackAction ?? NO_DATA}</dd>
                          </div>
                          <div className="flex flex-wrap gap-x-2">
                            <dt>需要物品</dt>
                            <dd className="break-words text-ink-700">
                              {task.requiresItems === null
                                ? NO_DATA
                                : task.requiresItems
                                  ? (task.itemType ?? '需要额外物品')
                                  : '不需要额外物品'}
                            </dd>
                          </div>
                        </dl>

                        {todayRow ? (
                          <p className="mt-2 break-words text-body-sm text-ink-900">
                            今天的记录：{CHECKIN_STATUS_LABELS[todayRow.status]}
                          </p>
                        ) : null}
                        {feedback ? (
                          <p className="mt-1 break-words text-meta text-ink-600">{feedback}</p>
                        ) : null}

                        {canCheckin ? (
                          <div className="mt-2">
                            <p className="text-meta text-ink-600">今天做得怎么样（三个选项同一层，不做评价）</p>
                            <div className="mt-1 flex flex-wrap gap-2">
                              {checkinButtons().map(({ status, label }) => (
                                <button
                                  key={status}
                                  type="button"
                                  className={BTN_TRI}
                                  disabled={busy}
                                  aria-pressed={todayRow?.status === status}
                                  data-testid={`fe07-checkin-${task.taskKey}-${status}`}
                                  onClick={() => onCheckin(task.id, status)}
                                >
                                  {label}
                                </button>
                              ))}
                            </div>
                          </div>
                        ) : (
                          <p className="mt-2 break-words text-meta text-ink-600">
                            {ended
                              ? '计划已结束，打卡已冻结，只能回看。'
                              : completed
                                ? '本周计划已完成，打卡只回看，不再新增。'
                                : paused
                                  ? '计划已暂停，先不催打卡。'
                                  : task.status === 'paused'
                                    ? '这件已暂停，本周不要求打卡。'
                                    : task.status === 'retired'
                                      ? '这件已移除，历史打卡保留。'
                                      : '当前没有可打卡的任务。'}
                          </p>
                        )}

                        {!ended ? (
                          <div className="mt-2 flex flex-wrap gap-2">
                            {task.status === 'active' ? (
                              <button
                                type="button"
                                className={BTN_SMALL}
                                disabled={busy}
                                onClick={() => onTaskStatus(task.id, 'paused')}
                              >
                                暂停
                              </button>
                            ) : null}
                            {task.status === 'paused' ? (
                              <button
                                type="button"
                                className={BTN_SMALL}
                                disabled={busy}
                                onClick={() => onTaskStatus(task.id, 'active')}
                              >
                                恢复
                              </button>
                            ) : null}
                            {task.status !== 'retired' ? (
                              <button
                                type="button"
                                className={BTN_SMALL}
                                disabled={busy}
                                onClick={() => onToggleLock(task)}
                              >
                                {task.locked ? '解锁' : '锁定'}
                              </button>
                            ) : null}
                            {task.status !== 'retired' ? (
                              <button
                                type="button"
                                className={BTN_SMALL}
                                disabled={busy}
                                onClick={() => onConfirmRetire(task.id)}
                              >
                                移除
                              </button>
                            ) : null}
                          </div>
                        ) : null}

                        {confirmRetire === task.id ? (
                          <div className="mt-2 rounded-card border border-watch-700/40 bg-watch-50 p-2">
                            <p className="break-words text-meta text-watch-700">
                              移除后本周不再提醒这件，历史打卡会保留；下一版计划可以重新加入。
                            </p>
                            <div className="mt-2 flex flex-wrap gap-2">
                              <button
                                type="button"
                                className={BTN_SMALL}
                                disabled={busy}
                                onClick={() => onTaskStatus(task.id, 'retired')}
                              >
                                确认移除
                              </button>
                              <button
                                type="button"
                                className={BTN_SMALL}
                                disabled={busy}
                                onClick={() => onConfirmRetire(null)}
                              >
                                取消
                              </button>
                            </div>
                          </div>
                        ) : null}
                      </li>
                    )
                  })}
                </ul>

                {editable ? (
                  <>
                    <h3 className="mt-4 text-body-sm font-semibold text-ink-900">计划状态</h3>
                    <div className="mt-1 flex flex-wrap gap-2">
                      {plan.status === 'active' ? (
                        <button
                          type="button"
                          className={BTN_SECONDARY}
                          disabled={busy}
                          onClick={() => onPlanStatus('paused')}
                        >
                          暂停计划
                        </button>
                      ) : null}
                      {plan.status === 'paused' ? (
                        <button
                          type="button"
                          className={BTN_SECONDARY}
                          disabled={busy}
                          onClick={() => onPlanStatus('active')}
                        >
                          恢复计划
                        </button>
                      ) : null}
                      <button
                        type="button"
                        className={BTN_SECONDARY}
                        disabled={busy}
                        onClick={() => onPlanStatus('completed')}
                      >
                        标记本周完成
                      </button>
                      <button
                        type="button"
                        className={BTN_SECONDARY}
                        disabled={busy}
                        onClick={() => onConfirmEnd(true)}
                      >
                        结束计划
                      </button>
                    </div>
                    {confirmEnd ? (
                      <div className="mt-2 rounded-card border border-watch-700/40 bg-watch-50 p-2">
                        <p className="break-words text-meta text-watch-700">
                          结束后内容、任务与打卡都会冻结，不能恢复；历史打卡仍可回看。
                        </p>
                        <div className="mt-2 flex flex-wrap gap-2">
                          <button
                            type="button"
                            className={BTN_SMALL}
                            disabled={busy}
                            onClick={() => onPlanStatus('ended')}
                          >
                            确认结束
                          </button>
                          <button
                            type="button"
                            className={BTN_SMALL}
                            disabled={busy}
                            onClick={() => onConfirmEnd(false)}
                          >
                            取消
                          </button>
                        </div>
                      </div>
                    ) : null}

                    <h3 className="mt-4 text-body-sm font-semibold text-ink-900">调整本周计划</h3>
                    <p className="break-words text-meta text-ink-600">
                      调整内容必须说明为什么变；最多 3 件；锁定的微任务会跨版本带入。
                    </p>
                    <div className="mt-2" role="radiogroup" aria-label="调整后的难度">
                      <span className="text-meta text-ink-600">难度</span>
                      <div className="mt-1 flex flex-wrap gap-2">
                        {[1, 2, 3].map((level) => (
                          <button
                            key={level}
                            type="button"
                            role="radio"
                            aria-checked={adjustLevel === level}
                            data-testid={`fe07-adjust-level-${level}`}
                            className={`${BTN_SMALL} text-center transition-colors active:bg-surface-2 ${
                              adjustLevel === level ? 'border-brand-700 bg-brand-50 text-brand-800' : ''
                            }`}
                            disabled={busy}
                            onClick={() => onAdjustLevel(level)}
                          >
                            {level} 级{level === 1 ? '（最低）' : ''}
                          </button>
                        ))}
                      </div>
                    </div>
                    <label className="mt-2 block">
                      <span className="text-meta text-ink-600">为什么这样调整（必填）</span>
                      <input
                        type="text"
                        className="mt-1 min-h-touch w-full min-w-0 rounded-control border border-line-strong bg-surface px-3 text-body-sm text-ink-900"
                        value={adjustReason}
                        maxLength={240}
                        disabled={busy}
                        data-testid="fe07-adjust-reason"
                        onChange={(event) => onAdjustReason(event.target.value)}
                      />
                    </label>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <button type="button" className={BTN_SECONDARY} disabled={busy} onClick={onAdjust}>
                        保存调整
                      </button>
                      <button type="button" className={BTN_SECONDARY} disabled={busy} onClick={onRegenerate}>
                        按最新因素选择更新
                      </button>
                    </div>

                    <h3 className="mt-4 text-body-sm font-semibold text-ink-900">版本恢复</h3>
                    <p className="break-words text-meta text-ink-600">
                      恢复会写成新版本；当前锁定的微任务会按规则带入，不丢锁定的那一件。
                    </p>
                    {restoreRevisions.length === 0 ? (
                      <p className="mt-1 break-words text-meta text-ink-600">暂无可恢复版本。</p>
                    ) : (
                      <>
                        <div
                          className="mt-1 flex flex-wrap gap-2"
                          role="radiogroup"
                          aria-label="选择要恢复的版本"
                        >
                          {restoreRevisions.map((revision) => (
                            <button
                              key={revision}
                              type="button"
                              role="radio"
                              aria-checked={restoreTarget === revision}
                              data-testid={`fe07-restore-${revision}`}
                              className={`${BTN_SMALL} transition-colors active:bg-surface-2 ${
                                restoreTarget === revision
                                  ? 'border-brand-700 bg-brand-50 text-brand-800'
                                  : ''
                              }`}
                              disabled={busy}
                              onClick={() => onRestoreTarget(revision)}
                            >
                              第 {revision} 版
                            </button>
                          ))}
                        </div>
                        <div className="mt-2">
                          <button
                            type="button"
                            className={BTN_SECONDARY}
                            data-testid="fe07-restore"
                            disabled={busy}
                            onClick={onRestore}
                          >
                            {restoreTarget === restoreRevisions[restoreRevisions.length - 1]
                              ? '恢复上一版'
                              : '恢复所选版本'}
                          </button>
                        </div>
                      </>
                    )}
                    {restoreError ? (
                      <p role="alert" className="mt-2 break-words text-meta text-watch-700">
                        {restoreError}
                      </p>
                    ) : null}
                  </>
                ) : null}

                {completed ? (
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      className={BTN_SECONDARY}
                      disabled={busy}
                      onClick={() => onConfirmEnd(true)}
                    >
                      结束计划
                    </button>
                  </div>
                ) : null}
                {completed && confirmEnd ? (
                  <div className="mt-2 rounded-card border border-watch-700/40 bg-watch-50 p-2">
                    <p className="break-words text-meta text-watch-700">
                      结束后内容、任务与打卡都会冻结，不能恢复；历史打卡仍可回看。
                    </p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <button
                        type="button"
                        className={BTN_SMALL}
                        disabled={busy}
                        onClick={() => onPlanStatus('ended')}
                      >
                        确认结束
                      </button>
                      <button
                        type="button"
                        className={BTN_SMALL}
                        disabled={busy}
                        onClick={() => onConfirmEnd(false)}
                      >
                        取消
                      </button>
                    </div>
                  </div>
                ) : null}

                {planView?.lockedNote ? (
                  <p className="mt-3 break-words text-meta text-ink-600">{planView.lockedNote}</p>
                ) : null}
              </>
            )}

            {!plan ? (
              <p className="mt-2 break-words text-meta text-ink-600">
                没有数据的字段一律显示「暂无数据」，不写 0。
              </p>
            ) : null}
          </section>

          <section
            className="rounded-card border border-line bg-surface p-4"
            aria-labelledby="fe07-weight-title"
            data-testid="fe07-weight"
          >
            <h2 id="fe07-weight-title" className="text-heading text-ink-900">
              体重记录
            </h2>
            <p className="mt-1 break-words text-meta text-ink-600">
              只做行为层记录，不提供热量、代餐、药物或减重方案；手动录入和设备同步分开显示。
              缺失日期不补点、不写 0。
            </p>

            <div className="mt-3 grid gap-2">
              <label className="block">
                <span className="text-meta text-ink-600">测量日（YYYY-MM-DD）</span>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={10}
                  className="mt-1 min-h-touch w-full min-w-0 rounded-control border border-line-strong bg-surface px-3 text-body-sm text-ink-900"
                  value={weightDate}
                  disabled={busy}
                  data-testid="fe07-weight-date"
                  onChange={(event) => onWeightDate(event.target.value)}
                />
              </label>
              <label className="block">
                <span className="text-meta text-ink-600">体重（kg，必填）</span>
                <input
                  type="text"
                  inputMode="decimal"
                  className="mt-1 min-h-touch w-full min-w-0 rounded-control border border-line-strong bg-surface px-3 text-body-sm text-ink-900"
                  value={weightKg}
                  disabled={busy}
                  data-testid="fe07-weight-kg"
                  onChange={(event) => onWeightKg(event.target.value)}
                />
              </label>
              <div role="radiogroup" aria-label="体重来源">
                <span className="text-meta text-ink-600">来源</span>
                <div className="mt-1 flex flex-wrap gap-2">
                  {WEIGHT_SOURCES.map((source) => (
                    <button
                      key={source}
                      type="button"
                      role="radio"
                      aria-checked={weightSource === source}
                      className={`${BTN_SMALL} transition-colors active:bg-surface-2 ${
                        weightSource === source ? 'border-brand-700 bg-brand-50 text-brand-800' : ''
                      }`}
                      disabled={busy}
                      onClick={() => onWeightSource(source)}
                    >
                      {WEIGHT_SOURCE_LABELS[source]}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <button
                  type="button"
                  className={BTN_PRIMARY}
                  data-testid="fe07-save-weight"
                  disabled={busy}
                  onClick={onSaveWeight}
                >
                  保存体重
                </button>
              </div>
            </div>

            <h3 className="mt-4 text-body-sm font-semibold text-ink-900">最近 28 天</h3>
            {weights.length === 0 ? (
              <p className="mt-1 break-words text-body-sm text-ink-700">暂无数据：还没有体重记录。</p>
            ) : (
              <ul className="mt-2 space-y-2" data-testid="fe07-weight-series">
                {weightSeriesDesc(weights).map((row) => (
                  <li
                    key={row.id}
                    className="flex flex-wrap items-baseline justify-between gap-2 rounded-card border border-line bg-canvas p-3"
                  >
                    <span className="break-words text-body-sm text-ink-900">
                      {dateRangeLabel(row.measuredDate, row.measuredDate)}
                    </span>
                    <span className="break-words text-body-sm text-ink-900">
                      {weightKgLabel(row.weightKg)}
                    </span>
                    <span className="break-words text-meta text-ink-600">
                      {WEIGHT_SOURCE_LABELS[row.source]}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section
            className="rounded-card border border-line bg-surface p-4"
            aria-labelledby="fe07-tip-title"
            data-testid="fe07-tip"
          >
            <h2 id="fe07-tip-title" className="text-heading text-ink-900">
              提示
            </h2>
            <p className="mt-1 break-words text-meta text-ink-600">
              生活方式提示每天最多 1 条，并计入每日非安全类提醒总量（默认 2 条）；不是额外加一条，
              也不代表每天都会收到。未接入真实推送通道，只在应用内显示，不能当作外部推送。
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                className={BTN_PRIMARY}
                disabled={busy}
                data-testid="fe07-tip-button"
                onClick={onTip}
              >
                现在生成一条提示
              </button>
            </div>

            {tip ? (
              <div className="mt-3 space-y-2" data-testid="fe07-tip-result">
                <p
                  className={`rounded-card border p-3 break-words text-body-sm ${
                    tip.delivered
                      ? 'border-good-700/30 bg-good-50 text-good-700'
                      : 'border-watch-700/40 bg-watch-50 text-watch-700'
                  }`}
                >
                  {tip.delivered ? '应用内提示：' : `本次未下发（${tipReasonLabel(tip.suppressReason)}）：`}
                  {tip.copy}
                </p>
                {tip.tip ? (
                  <p className="break-words text-meta text-ink-600">
                    对应微任务：{tip.tip.factorLabel} · {tip.tip.actionText} · {tip.tip.timeAnchorLabel}
                  </p>
                ) : null}
                <p className="break-words text-meta text-ink-600">
                  今日非安全类提醒还剩：
                  {tip.quota?.remaining === null || tip.quota?.remaining === undefined
                    ? NO_DATA
                    : `${tip.quota.remaining} 条（已含本条）`}
                  {tip.quota ? ` · 当前强度 ${tip.quota.intensity}，每天最多 ${tip.quota.dailyCap} 条` : ''}
                </p>
                <p className="break-words text-meta text-ink-600">
                  下发方式：应用内消息；推送通道：not_configured（未接入，不能当作外部推送）。
                </p>
              </div>
            ) : null}
          </section>

          <section
            className="rounded-card border border-line bg-surface p-4"
            aria-labelledby="fe07-attr-title"
            data-testid="fe07-attribution"
          >
            <h2 id="fe07-attr-title" className="text-heading text-ink-900">
              效果归因
            </h2>
            <p className="mt-1 break-words text-meta text-ink-600">
              只写「观察到变化 / 未观察到变化」，不写因果定论；样本晚数不足 3 晚只展示趋势，不判断效果。
            </p>

            {attributions.length === 0 ? (
              <StateBlock
                kind="empty"
                title="还没有归因记录"
                text="执行一段时间、同类样本 ≥3 晚后再看变化；样本不足时只展示趋势。"
              />
            ) : null}

            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                className={BTN_SECONDARY}
                disabled={busy || !plan || !planPrimary}
                data-testid="fe07-record-attribution"
                onClick={onRecordAttribution}
              >
                记录本期趋势（不判断效果）
              </button>
            </div>
            {!plan || !planPrimary ? (
              <p className="mt-1 break-words text-meta text-ink-600">
                需要先有本周计划与主攻因素，才能记录本期趋势。
              </p>
            ) : null}

            <ul className="mt-3 space-y-3">
              {latestAttributions(attributions).map((row) => (
                <li key={row.id} className="rounded-card border border-line bg-canvas p-3" data-testid="fe07-attr-card">
                  <div className="flex flex-col gap-1">
                    <p className="break-words text-body-sm font-medium text-ink-900">
                      {factorLabel(row.factor)} · {dateRangeLabel(row.periodStart, row.periodEnd)}
                    </p>
                    <div className="flex flex-wrap gap-1">
                      <Tag
                        text={conclusionLabel(row.conclusion, row.conclusionLabel)}
                        tone={row.conclusion === 'insufficient_sample' || row.conclusion === 'cannot_attribute' ? 'watch' : 'brand'}
                      />
                    </div>
                  </div>
                  <p className="mt-1 break-words text-meta text-ink-600">
                    {attributionCausalLabel(row.conclusion, row.causalLabel)}
                  </p>
                  <p className="break-words text-meta text-ink-600">
                    样本晚数：{sampleNightsLabel(row.sampleNights)} · {row.sampleNote}
                  </p>
                  {row.sampleNights !== null && row.sampleNights < 3 ? (
                    <p className="break-words text-meta text-watch-700">{SAMPLE_SHORT_NOTE}</p>
                  ) : null}
                  {row.conclusionNote ? (
                    <p className="mt-1 break-words text-meta text-ink-600">{row.conclusionNote}</p>
                  ) : null}

                  <div className="mt-2 text-meta text-ink-600">
                    <p className="font-medium text-ink-700">执行段</p>
                    {row.execution === null ? (
                      <p>{NO_DATA}</p>
                    ) : (
                      <>
                        <p className="break-words">
                          任务 {executionNumber(row.execution, 'taskCount') ?? NO_DATA} 件 · 应打卡
                          {` ${executionNumber(row.execution, 'expectedTaskDays') ?? NO_DATA} `}次 · 已打卡
                          {` ${executionNumber(row.execution, 'checkedCount') ?? NO_DATA} `}次
                        </p>
                        <p className="break-words">
                          做到 {executionNumber(row.execution, 'doneCount') ?? NO_DATA} 次 · 换做法
                          {` ${executionNumber(row.execution, 'alternativeCount') ?? NO_DATA} `}次 · 没做到
                          {` ${executionNumber(row.execution, 'notDoneCount') ?? NO_DATA} `}次 · 完成率
                          {` ${percentLabel(executionNumber(row.execution, 'completionRate'))}`}
                        </p>
                      </>
                    )}
                  </div>

                  <div className="mt-2 text-meta text-ink-600">
                    <p className="font-medium text-ink-700">中间指标</p>
                    {row.intermediateMetrics === null ? (
                      <p>{NO_DATA}</p>
                    ) : (
                      <ul className="space-y-1">
                        {metricEntries(row.intermediateMetrics).map((entry) => (
                          <li key={entry.key} className="break-words">
                            {entry.label}：{entry.value}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  <div className="mt-2 text-meta text-ink-600">
                    <p className="font-medium text-ink-700">结果指标</p>
                    {row.resultMetrics === null ? (
                      <p>{NO_DATA}</p>
                    ) : (
                      <ul className="space-y-1">
                        {metricEntries(row.resultMetrics).map((entry) => (
                          <li key={entry.key} className="break-words">
                            {entry.label}：{entry.value}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  <p className="mt-2 break-words text-meta text-ink-600">
                    可比性：{comparableLabel(row.comparable)} · 执行周数：{row.executionWeeks ?? NO_DATA}
                  </p>
                  <p className="break-words text-meta text-ink-600">{row.confoundersNote}</p>
                  <p className="break-words text-meta text-ink-600">下一步：{nextActionLabel(row.nextAction)}</p>
                  <p className="break-words text-meta text-ink-600">
                    第 {row.revision} 版 · 结论与样本提示来自服务端，页面不改写。
                  </p>
                  {row.missingFields.length > 0 ? (
                    <p className="break-words text-meta text-ink-600">
                      本期暂无数据的字段：{row.missingFields.map((field) => missingFieldLabel(field)).join('、')}
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          </section>
        </>
      ) : null}

      <Disclaimer text={disclaimerText('SA-1')} />
    </main>
  )
}

function roleLabel(role: FactorSelectionView['factors'][number]['role']): string {
  const map: Record<string, string> = {
    primary: '主攻',
    observation: '观察',
    not_selected: '未选择',
    excluded: '本季度不主动提',
  }
  return map[role] ?? role
}
