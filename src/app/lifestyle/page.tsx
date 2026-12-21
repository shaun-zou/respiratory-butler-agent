'use client'

/**
 * FE-07 生活方式 P1 页面（PG-16；FR-LIFE-01~13；AC-20a 主）。
 *
 * 数据来源只有 BE-07 的七个契约：
 * - GET/POST `/api/lifestyle/factors`：因素选择、主攻/观察；
 * - GET/POST `/api/lifestyle/plans`：周计划生成、调整、暂停/恢复/完成/结束、版本恢复、询问确认；
 * - GET/PATCH `/api/lifestyle/tasks`：微任务状态与用户锁定（页面用 PATCH）；
 * - GET/POST `/api/lifestyle/checkins`：三态打卡、断签/期末恢复询问；
 * - POST `/api/lifestyle/tips`：每日 ≤1 的生活方式提示；
 * - GET/POST `/api/lifestyle/attributions`：归因与本期趋势记录；
 * - GET/POST `/api/lifestyle/weights`：体重序列与手动录入。
 *
 * 本页不改接口、不改判定、不发真实推送、不新增事件名：
 * - 因素选择的「有 3 晚以上记录」是用户自述，不冒充设备数据；
 * - 多个可主攻因素没有已确认排序时，页面显示「暂无数据 + 排序待确认」，不自行挑一个；
 * - `ended` 计划只读；锁定任务显式标识；恢复/断签确认失败可重试；
 * - 缺失一律「暂无数据」，不写 0；归因固定「不构成因果结论」。
 */

import { useCallback, useEffect, useState } from 'react'
import { LifestylePanel } from '@/components/LifestylePanel'
import { addDays } from '@/lib/lifestyle/calendar'
import {
  choicesFromRows,
  factorPayload,
  restoreRevisions,
  smallerAbilityLevel,
  todayKey,
  type AttributionView,
  type CheckinView,
  type EngagementView,
  type FactorCatalogItemView,
  type FactorChoiceKey,
  type FactorSelectionView,
  type PlanSummaryView,
  type PlanViewData,
  type TipResultView,
  type WeightSeriesView,
} from '@/lib/lifestyle/view'
import type {
  LifestyleCheckinStatus,
  LifestyleFactorCode,
  LifestyleTaskStatus,
  LifestyleWeightSource,
} from '@/lib/db/schema'

interface FactorsResponse {
  selection: FactorSelectionView
  catalog: FactorCatalogItemView[]
}

interface FactorSaveResponse extends FactorSelectionView {
  rankNote: string | null
  catalog: FactorCatalogItemView[]
}

interface PlansResponse {
  at: string
  weekStart: string | null
  view: PlanViewData | null
  plans: PlanSummaryView[]
}

interface WeightsResponse {
  userId: string
  from: string | null
  to: string | null
  series: WeightSeriesView[]
}

interface CheckinsResponse {
  at: string
  weekStart: string
  checkins: CheckinView[]
  planStatus: string | null
  engagement: EngagementView
}

interface AttributionsResponse {
  attributions: AttributionView[]
  notCausalLabel: string
}

function errorText(payload: unknown): string {
  if (payload && typeof payload === 'object') {
    const record = payload as { error?: unknown; message?: unknown }
    const code = typeof record.error === 'string' ? record.error : null
    const message = typeof record.message === 'string' ? record.message : null
    const map: Record<string, string> = {
      invalid_input: '这次提交没有通过校验，请按提示修改后再试。',
      task_limit_exceeded: '微任务最多 3 件，这次没有改版。',
      plan_ended_frozen: '计划已结束，内容、任务与打卡已冻结。',
      plan_not_found: '还没有本周计划。',
      task_not_found: '找不到这件微任务，请刷新后再试。',
      internal_error: '这次没完成，可以稍后再试。',
    }
    if (code && map[code]) return message ?? map[code]!
    if (message) return message
  }
  return '这次没完成，可以稍后再试。'
}

async function readJson<T>(res: Response): Promise<T> {
  const payload = (await res.json().catch(() => null)) as unknown
  if (!res.ok) throw new Error(errorText(payload))
  return payload as T
}

/** 证据/复核专用：带时区的 ISO 时间；只作为 `at` 参数传给真实接口，不改变规则 */
function readAtParam(): string | null {
  if (typeof window === 'undefined') return null
  const raw = new URLSearchParams(window.location.search).get('at')
  if (!raw) return null
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(raw)) return null
  return Number.isNaN(Date.parse(raw)) ? null : raw
}

/** 体重序列窗口：最近 28 天；缺失日期不补点 */
function weightQueryFor(at: string | null): string {
  const day = todayKey(at)
  return `?from=${addDays(day, -28)}&to=${day}`
}

export default function LifestylePage() {
  const [atParam, setAtParam] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [formError, setFormError] = useState<string | null>(null)

  const [selection, setSelection] = useState<FactorSelectionView | null>(null)
  const [catalog, setCatalog] = useState<FactorCatalogItemView[]>([])
  const [rankNote, setRankNote] = useState<string | null>(null)
  const [choices, setChoices] = useState<Record<string, FactorChoiceKey>>({})
  const [planView, setPlanView] = useState<PlanViewData | null>(null)
  const [planSummaries, setPlanSummaries] = useState<PlanSummaryView[]>([])
  const [checkins, setCheckins] = useState<CheckinView[]>([])
  const [engagement, setEngagement] = useState<EngagementView | null>(null)
  const [taskFeedback, setTaskFeedback] = useState<Record<number, string>>({})
  const [tip, setTip] = useState<TipResultView | null>(null)
  const [attributions, setAttributions] = useState<AttributionView[]>([])
  const [weights, setWeights] = useState<WeightSeriesView[]>([])
  const [weightDate, setWeightDate] = useState('')
  const [weightKg, setWeightKg] = useState('')
  const [weightSource, setWeightSource] = useState<LifestyleWeightSource>('manual')

  const [confirmEnd, setConfirmEnd] = useState(false)
  const [confirmRetire, setConfirmRetire] = useState<number | null>(null)
  const [adjustLevel, setAdjustLevel] = useState(1)
  const [adjustReason, setAdjustReason] = useState('')
  const [restoreTarget, setRestoreTarget] = useState<number | null>(null)
  const [restoreError, setRestoreError] = useState<string | null>(null)

  const today = todayKey(atParam)

  const load = useCallback(
    async (at: string | null) => {
      setLoading(true)
      setLoadError(null)
      const query = at ? `?at=${encodeURIComponent(at)}` : ''
      const weightQuery = weightQueryFor(at)
      try {
        const [factorRes, planRes, checkinRes, attributionRes, weightRes] = await Promise.all([
          fetch('/api/lifestyle/factors', { cache: 'no-store' }),
          fetch(`/api/lifestyle/plans${query}`, { cache: 'no-store' }),
          fetch(`/api/lifestyle/checkins${query}`, { cache: 'no-store' }),
          fetch('/api/lifestyle/attributions', { cache: 'no-store' }),
          fetch(`/api/lifestyle/weights${weightQuery}`, { cache: 'no-store' }),
        ])
        const factors = await readJson<FactorsResponse>(factorRes)
        const plans = await readJson<PlansResponse>(planRes)
        const checkinData = await readJson<CheckinsResponse>(checkinRes)
        const attributionData = await readJson<AttributionsResponse>(attributionRes)
        const weightData = await readJson<WeightsResponse>(weightRes)

        setSelection(factors.selection)
        setCatalog(factors.catalog)
        setChoices(choicesFromRows(factors.selection.factors))
        setPlanView(plans.view)
        setPlanSummaries(plans.plans)
        setCheckins(checkinData.checkins)
        setEngagement(checkinData.engagement)
        setAttributions(attributionData.attributions)
        setWeights(weightData.series)
        setAdjustLevel(plans.view?.plan.abilityLevel ?? 1)
        setConfirmEnd(false)
        setConfirmRetire(null)
        setRestoreTarget(null)
        setRestoreError(null)
      } catch (error) {
        const message = error instanceof Error ? error.message : ''
        setLoadError(
          message && message !== 'Failed to fetch' ? message : '这次没加载出来，可以稍后再试。',
        )
      } finally {
        setLoading(false)
      }
    },
    [],
  )

  useEffect(() => {
    const at = readAtParam()
    setAtParam(at)
    void load(at)
  }, [load])

  async function run(action: () => Promise<void>, success?: string) {
    setBusy(true)
    setFormError(null)
    setNotice(null)
    try {
      await action()
      if (success) setNotice(success)
    } catch (error) {
      setFormError(error instanceof Error ? error.message : '这次没完成，可以稍后再试。')
    } finally {
      setBusy(false)
    }
  }

  function post<T>(url: string, body: Record<string, unknown>): Promise<T> {
    return fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }).then((res) => readJson<T>(res))
  }

  function patch<T>(url: string, body: Record<string, unknown>): Promise<T> {
    return fetch(url, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }).then((res) => readJson<T>(res))
  }

  const atBody = atParam ? { at: atParam } : {}

  async function saveFactors() {
    await run(async () => {
      const factors = Object.entries(choices)
        .map(([factor, choice]) => factorPayload(factor as LifestyleFactorCode, choice, today))
        .filter((item): item is NonNullable<typeof item> => item !== null)
      if (factors.length === 0) {
        throw new Error('至少选择一个因素，或选择「本季度先不主动提」留痕。')
      }
      const saved = await post<FactorSaveResponse>('/api/lifestyle/factors', { factors })
      setSelection(saved)
      setChoices(choicesFromRows(saved.factors))
      setRankNote(saved.rankNote)
      if (saved.catalog) setCatalog(saved.catalog)
      await load(atParam)
      setRankNote(saved.rankNote)
    }, '已保存因素选择。')
  }

  async function generate() {
    await run(async () => {
      await post<unknown>('/api/lifestyle/plans', { action: 'generate', ...atBody })
      await load(atParam)
    }, '已按因素选择生成本周计划（最多 3 件微任务）。')
  }

  async function regenerate() {
    if (!adjustReason.trim()) {
      setFormError('更新计划内容前，请先写一句为什么变。')
      return
    }
    await run(async () => {
      await post<unknown>('/api/lifestyle/plans', {
        action: 'generate',
        adjustmentReason: adjustReason.trim(),
        ...atBody,
      })
      setAdjustReason('')
      await load(atParam)
    }, '已按最新因素选择更新本周计划。')
  }

  async function adjust() {
    if (!planView) return
    if (!adjustReason.trim()) {
      setFormError('调整计划内容前，请先写一句为什么变。')
      return
    }
    await run(async () => {
      await post<unknown>('/api/lifestyle/plans', {
        action: 'adjust',
        weekStart: planView.plan.weekStart,
        abilityLevel: adjustLevel,
        adjustmentReason: adjustReason.trim(),
      })
      setAdjustReason('')
      await load(atParam)
    }, '已保存本周调整。')
  }

  async function planStatus(
    status: 'active' | 'paused' | 'completed' | 'ended',
    weekStartOverride?: string,
  ) {
    const weekStart = weekStartOverride ?? planView?.plan.weekStart
    if (!weekStart) return
    await run(async () => {
      await post<unknown>('/api/lifestyle/plans', {
        action: 'status',
        weekStart,
        status,
        reason:
          status === 'paused'
            ? '用户在本页暂停计划'
            : status === 'active'
              ? '用户在本页恢复计划'
              : status === 'completed'
                ? '用户在本页标记本周完成'
                : '用户在本页结束计划',
      })
      setConfirmEnd(false)
      await load(atParam)
    }, status === 'ended' ? '计划已结束，内容、任务与打卡已冻结。' : '计划状态已更新。')
  }

  async function checkin(taskId: number, status: LifestyleCheckinStatus) {
    await run(async () => {
      const result = await post<{ feedback: string }>('/api/lifestyle/checkins', {
        taskId,
        status,
        hasDeviceData: false,
        ...atBody,
      })
      setTaskFeedback((prev) => ({ ...prev, [taskId]: result.feedback }))
      await load(atParam)
      setTaskFeedback((prev) => ({ ...prev, [taskId]: result.feedback }))
    })
  }

  async function taskStatus(taskId: number, status: LifestyleTaskStatus) {
    await run(async () => {
      await patch<unknown>('/api/lifestyle/tasks', { taskId, status })
      setConfirmRetire(null)
      await load(atParam)
    }, status === 'retired' ? '已移除这件，历史打卡保留。' : '微任务状态已更新。')
  }

  async function toggleLock(task: { id: number; status: LifestyleTaskStatus; locked: boolean }) {
    await run(async () => {
      await patch<unknown>('/api/lifestyle/tasks', {
        taskId: task.id,
        status: task.status,
        locked: !task.locked,
      })
      await load(atParam)
    }, task.locked ? '已解锁这件微任务。' : '已锁定这件微任务；调整计划时会跨版本带入。')
  }

  async function dispatchTip() {
    await run(async () => {
      const result = await post<TipResultView>('/api/lifestyle/tips', { ...atBody })
      setTip(result)
      if (result.quota) {
        await load(atParam)
      }
    })
  }

  async function recordAttribution() {
    if (!planView?.plan.primaryFactor) return
    const periodStart = planView.plan.weekStart
    const periodEnd = today < periodStart ? periodStart : today
    await run(async () => {
      await post<unknown>('/api/lifestyle/attributions', {
        factor: planView.plan.primaryFactor,
        weekStart: planView.plan.weekStart,
        periodStart,
        periodEnd,
        computeExecutionFromCheckins: true,
        sampleNights: null,
        conclusion: 'insufficient_sample',
        conclusionNote: '本期没有可用的同类样本晚数，只展示趋势，不判断效果。',
      })
      const res = await fetch('/api/lifestyle/attributions', { cache: 'no-store' })
      const data = await readJson<AttributionsResponse>(res)
      setAttributions(data.attributions)
    }, '已记录本期趋势：样本不足时只展示趋势，不判断效果。')
  }

  async function saveWeight() {
    const date = weightDate || today
    const value = Number(weightKg)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) {
      setFormError('请输入有效测量日（YYYY-MM-DD）。')
      return
    }
    if (date > today) {
      setFormError('测量日不能晚于今天。')
      return
    }
    if (!weightKg.trim() || !Number.isFinite(value) || value <= 0) {
      setFormError('请输入大于 0 的体重（kg）。')
      return
    }
    await run(async () => {
      await post<unknown>('/api/lifestyle/weights', {
        measuredDate: date,
        weightKg: value,
        source: weightSource,
      })
      const res = await fetch(`/api/lifestyle/weights${weightQueryFor(atParam)}`, {
        cache: 'no-store',
      })
      const data = await readJson<WeightsResponse>(res)
      setWeights(data.series)
      setWeightKg('')
      setWeightDate(today)
    }, '已记录体重。缺失日期不会补点，也不写 0。')
  }

  async function restorePlan() {
    if (!planView) return
    const summary = planSummaries.find((item) => item.weekStart === planView.plan.weekStart)
    const available = summary ? restoreRevisions(summary.revisions, summary.revision) : []
    const target = restoreTarget ?? available[available.length - 1] ?? null
    if (target === null) {
      setRestoreError('暂无可恢复版本。')
      return
    }
    setBusy(true)
    setRestoreError(null)
    setNotice(null)
    try {
      await post<unknown>('/api/lifestyle/plans', {
        action: 'restore',
        weekStart: planView.plan.weekStart,
        targetRevision: target,
      })
      await load(atParam)
      setNotice('已恢复所选版本；当前锁定的微任务已按规则带入。')
    } catch (error) {
      const message = error instanceof Error ? error.message : '这次没恢复成功。'
      setRestoreError(`${message} 可重试，当前计划未改变。`)
    } finally {
      setBusy(false)
    }
  }

  async function acknowledge(kind: 'interruption_skip' | 'pause_resume', success: string) {
    const weekStart = engagement?.weekStart ?? planView?.plan.weekStart ?? null
    if (!weekStart || !engagement?.ackKey) {
      setFormError('这次询问的确认标识已失效，请刷新后再试。')
      return
    }
    await run(async () => {
      await post<unknown>('/api/lifestyle/plans', {
        action: 'ack',
        weekStart,
        kind,
        ackKey: engagement.ackKey,
      })
      await load(atParam)
    }, success)
  }

  async function interruption(option: string) {
    if (option === 'skip_for_now') {
      await acknowledge('interruption_skip', '这次先不做，本周不再询问；计划还在，随时可以回来。')
      return
    }
    if (option === 'keep_paused') {
      await acknowledge('pause_resume', '已确认继续暂停，本周不再询问。')
      return
    }
    if (!planView) return
    if (option === 'pause_week') {
      await planStatus('paused')
      return
    }
    if (option === 'smaller_task') {
      const level = smallerAbilityLevel(planView.plan.abilityLevel)
      await run(async () => {
        await post<unknown>('/api/lifestyle/plans', {
          action: 'adjust',
          weekStart: planView.plan.weekStart,
          abilityLevel: level,
          adjustmentReason: '用户选择换个更小的任务（本周难度下调）',
        })
        await load(atParam)
      }, '已换成更小的版本。')
      return
    }
    if (option === 'resume_plan') {
      await planStatus('active', engagement?.weekStart ?? undefined)
    }
  }

  const currentPlanSummary = planView
    ? planSummaries.find((item) => item.weekStart === planView.plan.weekStart) ?? null
    : null
  const availableRestoreRevisions = currentPlanSummary
    ? restoreRevisions(currentPlanSummary.revisions, currentPlanSummary.revision)
    : []
  const selectedRestoreRevision =
    restoreTarget ?? availableRestoreRevisions[availableRestoreRevisions.length - 1] ?? null

  return (
    <LifestylePanel
      loading={loading}
      loadError={loadError}
      notice={notice}
      formError={formError}
      busy={busy}
      atParam={atParam}
      today={today}
      selection={selection}
      catalog={catalog}
      rankNote={rankNote}
      choices={choices}
      planView={planView}
      checkins={checkins}
      engagement={engagement}
      taskFeedback={taskFeedback}
      tip={tip}
      attributions={attributions}
      weights={weights}
      weightDate={weightDate || today}
      weightKg={weightKg}
      weightSource={weightSource}
      restoreRevisions={availableRestoreRevisions}
      restoreTarget={selectedRestoreRevision}
      restoreError={restoreError}
      confirmEnd={confirmEnd}
      confirmRetire={confirmRetire}
      adjustLevel={adjustLevel}
      adjustReason={adjustReason}
      onChoice={(factor, choice) => setChoices((prev) => ({ ...prev, [factor]: choice }))}
      onSaveFactors={() => void saveFactors()}
      onGenerate={() => void generate()}
      onRegenerate={() => void regenerate()}
      onCheckin={(taskId, status) => void checkin(taskId, status)}
      onTaskStatus={(taskId, status) => void taskStatus(taskId, status)}
      onToggleLock={(task) => void toggleLock(task)}
      onConfirmRetire={setConfirmRetire}
      onPlanStatus={(status) => void planStatus(status)}
      onConfirmEnd={setConfirmEnd}
      onAdjustLevel={setAdjustLevel}
      onAdjustReason={setAdjustReason}
      onAdjust={() => void adjust()}
      onRestoreTarget={setRestoreTarget}
      onRestore={() => void restorePlan()}
      onInterruption={(option) => void interruption(option)}
      onWeightDate={setWeightDate}
      onWeightKg={setWeightKg}
      onWeightSource={setWeightSource}
      onSaveWeight={() => void saveWeight()}
      onTip={() => void dispatchTip()}
      onRecordAttribution={() => void recordAttribution()}
      onRetry={() => void load(atParam)}
    />
  )
}
