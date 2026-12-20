import type { ChartSpec } from '@/lib/reports/chart-spec'

/**
 * 图表卡（FR-RPT-06 第 1)~3) 条）。
 *
 * 标题即结论；每张图只有 1 个主变量；趋势线 + 参考线；
 * 达标/未达标同时用颜色、图标与文字区分；单位与口径固定标注。
 */
export function TrendChart({ chart }: { chart: ChartSpec }) {
  const values = chart.points.map((p) => p.value).filter((v): v is number => v !== null)
  const max = Math.max(chart.reference.value, ...(values.length > 0 ? values : [chart.reference.value]))
  const min = Math.min(0, ...(values.length > 0 ? values : [0]))
  const span = max - min || 1
  const width = 300
  const height = 110
  const pad = 10
  const step = chart.points.length > 1 ? (width - pad * 2) / (chart.points.length - 1) : 0
  const yOf = (v: number) => height - pad - ((v - min) / span) * (height - pad * 2)
  const xOf = (i: number) => (chart.points.length > 1 ? pad + i * step : width / 2)

  const trendPath = chart.points
    .map((p, i) => (p.value === null ? null : `${xOf(i)},${yOf(p.value)}`))
    .filter((s): s is string => s !== null)
    .join(' ')

  const valueLabel = (v: number | null) => (v === null ? '无有效数据' : `${v} ${chart.unit}`)

  return (
    <section className="rounded-card border border-line bg-surface p-4">
      <h3 className="text-sm font-semibold text-ink-900">{chart.title}</h3>
      <p className="mt-1 text-meta text-ink-600">
        主变量：{chart.metric}｜单位：{chart.unit}
      </p>

      {chart.points.length === 0 ? (
        <p className="mt-3 text-sm text-ink-600">暂无可展示的数据。</p>
      ) : (
        <>
          <svg
            role="img"
            aria-label={`${chart.title} 单位 ${chart.unit}`}
            viewBox={`0 0 ${width} ${height}`}
            className="mt-2 aspect-[300/110] h-auto w-full"
          >
            <line
              x1={pad}
              x2={width - pad}
              y1={yOf(chart.reference.value)}
              y2={yOf(chart.reference.value)}
              stroke="#94a3b8"
              strokeDasharray="6 4"
            />
            <text x={pad} y={Math.max(10, yOf(chart.reference.value) - 4)} fontSize="9" fill="#475569">
              {chart.reference.label}
            </text>
            {chart.mode === 'trend' && trendPath.length > 0 ? (
              <polyline points={trendPath} fill="none" stroke="#0f172a" strokeWidth="1.5" />
            ) : null}
            {chart.points.map((p, i) =>
              p.value === null ? null : (
                <circle
                  key={p.nightDate}
                  cx={xOf(i)}
                  cy={yOf(p.value)}
                  r={3}
                  fill={p.status === 'ok' ? '#0f766e' : '#b45309'}
                  stroke="#ffffff"
                  strokeWidth="1"
                />
              ),
            )}
          </svg>

          {chart.mode === 'scatter' && chart.note ? (
            <p className="text-meta text-watch-700">{chart.note}</p>
          ) : null}

          <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-meta text-ink-600">
            {chart.legend.map((l) => (
              <li key={l.status}>
                <span aria-hidden="true">{l.marker}</span> {l.label}
              </li>
            ))}
          </ul>

          <ul className="mt-2 grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] gap-x-3 gap-y-1 text-meta text-ink-600">
            {chart.points.map((p) => {
              const legend = chart.legend.find((l) => l.status === p.status)
              return (
                <li key={`${p.nightDate}-value`}>
                  {p.nightDate} {legend?.marker ?? '—'} {valueLabel(p.value)}
                </li>
              )
            })}
          </ul>
        </>
      )}

      <p className="mt-2 text-meta text-ink-600">{chart.caliber}</p>
    </section>
  )
}
