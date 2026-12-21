/**
 * M2-2 FE-05 周报对比基线展示卡（FR-RPT-05 / S2）。
 *
 * 只读消费 BE-03 `GET /api/reports/weekly/comparison` 的 `comparison` 载荷：
 * - 自身历史始终展示（近 14 晚口径与周报同源，前端不重算）；
 * - 人群对照仅在服务端 `available` 时展示分位区间，其余状态只展示自身历史并给出降级说明；
 * - 缺失一律显示「暂无数据」，不写 0、不推测；
 * - 不出现月报 / 30 天对比入口（月报未实现，`surface=monthly` 返回 400），
 *   也不出现因果、诊断、分档与跨用户比较措辞；
 * - 320 宽 + 1.5 倍字号靠 flex-wrap / break-words / min-w-0 自适应，不横向溢出（AC-20a）；
 *   本卡不放可点元素，按钮仅在页面级降级态出现并沿用 min-h-touch。
 *
 * 验收追溯见 docs/m2/fe-05-ac-trace.md。
 */

import { PlaceholderBadge } from '@/components/PlaceholderBadge'
import { formatUsage } from '@/lib/rules/metrics'
import type {
  PopulationComparison,
  SelfComparisonItem,
  WeeklyComparisonPayload,
} from '@/lib/reports/comparison'
import type { MetricKey } from '@/lib/reports/metric-detail'

/**
 * 周报位（surface=weekly）不放开人群对照。
 * 不指向尚未交付的追问入口，避免承诺未上线能力。
 */
const NOT_REQUESTED_NOTE = '人群参照暂未开放；本次只做自身历史对比。'

function valueText(metric: MetricKey, value: number, unit: string): string {
  return metric === 'usage' ? formatUsage(value) : `${value} ${unit}`
}

function deviationText(item: SelfComparisonItem): string | null {
  const deviation = item.baselineDeviation
  if (deviation === null) return null
  if (deviation.absolute === 0) return '与对照基线持平'
  const sign = deviation.absolute > 0 ? '+' : '−'
  const absolute = valueText(item.metric, Math.abs(deviation.absolute), item.unit)
  const percent =
    deviation.percent === null
      ? ''
      : `（${deviation.percent > 0 ? '+' : deviation.percent < 0 ? '−' : ''}${Math.abs(deviation.percent)}%）`
  // 个人基线未建立时对照的是绝对标准，不能写成「较基线」，避免误读为个人变化
  const prefix = item.baseline.isAbsoluteFallback ? '与绝对标准相差' : '较基线'
  return `${prefix} ${sign}${absolute}${percent}`
}

function baselineLine(item: SelfComparisonItem): string {
  const baseline = `对照基线 ${valueText(item.metric, item.baseline.p50, item.unit)}｜来源：${item.baseline.sourceLabel}`
  const deviation = deviationText(item)
  return deviation === null ? baseline : `${baseline}｜${deviation}`
}

function populationNote(
  population: PopulationComparison,
  surface: WeeklyComparisonPayload['surface'],
): string {
  // 二级防线：即使服务端回归把 available 放进周报位，也不能在周报页展示人群分位
  const blockedBySurface = population.status === 'available' && surface !== 'user_ask'
  return population.status === 'not_requested' || blockedBySurface ? NOT_REQUESTED_NOTE : population.note
}

function percentileText(metric: MetricKey, value: number | null, unit: string): string {
  return value === null ? '—' : valueText(metric, value, unit)
}

export function WeeklyComparisonCard({ comparison }: { comparison: WeeklyComparisonPayload }) {
  const { population } = comparison
  // 二级防线：人群分位只在用户主动追问位展示，周报位即使收到 available 也不渲染
  const populationVisible = population.available && comparison.surface === 'user_ask'
  const range = comparison.window
  const rangeText =
    range.from === ''
      ? '—'
      : range.to && range.to !== range.from
        ? `${range.from} 至 ${range.to}`
        : range.from

  return (
    <section aria-label="对比基线" className="rounded-card border border-line bg-surface p-4">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-1">
        <h2 className="text-heading text-ink-700">
          对比基线
          <PlaceholderBadge />
        </h2>
        <span className="text-meta text-ink-600">
          近 {comparison.windowNights} 晚窗口 · {comparison.sampleNights} 晚可用
        </span>
      </div>
      <p className="mt-1 break-words text-meta text-ink-600">数据范围 {rangeText}</p>

      <h3 className="mt-3 text-sm font-medium text-ink-700">自身历史</h3>
      <ul className="mt-2 space-y-2">
        {comparison.self.map((item) => (
          <li key={item.metric} className="rounded-card border border-line p-3">
            <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
              <span className="text-sm font-medium text-ink-900">{item.label}</span>
              <span className="break-words text-body tabular-nums text-ink-900">
                {item.windowAverageText ?? '—（暂无数据）'}
              </span>
            </div>
            <p className="mt-1 break-words text-sm text-ink-700">{item.text}</p>
            <p className="mt-1 break-words text-meta text-ink-600">{baselineLine(item)}</p>
            {item.note ? (
              <p className="mt-1 break-words text-meta text-ink-600">{item.note}</p>
            ) : null}
          </li>
        ))}
      </ul>

      <h3 className="mt-4 text-sm font-medium text-ink-700">人群参照</h3>
      <p className="mt-1 break-words text-meta text-ink-600">
        {populationNote(population, comparison.surface)}
      </p>
      {populationVisible ? (
        <ul className="mt-2 space-y-2">
          {population.items.map((item) => (
            <li key={item.metric} className="rounded-card border border-line p-3">
              <p className="break-words text-sm text-ink-900">
                当前 {item.currentValueText ?? '—'}｜人群 P25 {percentileText(item.metric, item.p25, item.unit)} ·
                P50 {percentileText(item.metric, item.p50, item.unit)} · P75{' '}
                {percentileText(item.metric, item.p75, item.unit)}
              </p>
              {item.text ? <p className="mt-1 break-words text-meta text-ink-600">{item.text}</p> : null}
            </li>
          ))}
        </ul>
      ) : null}

      <p className="mt-3 break-words border-t border-line pt-2 text-meta text-ink-600">
        {comparison.caliber.note}
      </p>
    </section>
  )
}
