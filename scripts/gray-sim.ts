/**
 * 灰度仿真报告（不接真实流量）。
 *
 * 运行：npm run gray:sim
 * 输出：5% / 20% / 100% 三档的确定性分流、每档 3 天观察窗指标、回滚演练结果。
 */

import {
  DEGRADATION_LIMIT,
  GRAY_FLAG,
  GRAY_STAGES,
  GUARDRAILS,
  OBSERVATION_DAYS,
  ROLLBACK_SLA_MINUTES,
  degradationOf,
  formatPercent,
  guardrailOf,
  runGraySimulation,
} from '@/lib/release/gray'

function fmt(value: number, unit: 'ratio' | 'ms'): string {
  return unit === 'ms' ? `${Math.round(value)}ms` : `${(value * 100).toFixed(2)}%`
}

function main(): void {
  const report = runGraySimulation()

  console.log('── 灰度仿真（不接真实流量）──')
  console.log(
    `开关 ${GRAY_FLAG}：${GRAY_STAGES.join('% → ')}%，每档观察 ${OBSERVATION_DAYS} 天；护栏任一劣化 >${DEGRADATION_LIMIT * 100}% 触发回滚；回滚 SLA ≤${ROLLBACK_SLA_MINUTES} 分钟`,
  )
  console.log(`护栏：${GUARDRAILS.map((g) => `${g.label}(${g.direction === 'up_bad' ? '升即劣化' : '降即劣化'})`).join('、')}`)

  for (const stage of report.stages) {
    console.log(`\n── ${stage.label} ──`)
    console.log(
      `分流：treatment ${stage.assignment.treatment} / control ${stage.assignment.control}（实际 ${(stage.assignment.treatmentRate * 100).toFixed(1)}%，目标 ${stage.percent}%）`,
    )
    for (const day of stage.days) {
      const cells = day.samples
        .map((s) => {
          const spec = guardrailOf(s.metric)
          const degradation = s.metric === day.worst.metric ? day.worst.degradation : degradationOf(s)
          const mark = day.breachedMetrics.includes(s.metric) ? '⚠' : ''
          return `${spec.label} ${fmt(s.control, spec.unit)}→${fmt(s.treatment, spec.unit)}(${formatPercent(degradation)})${mark}`
        })
        .join('｜')
      console.log(`day${day.day}${day.breached ? ' ❌' : ' ✅'} ${cells}`)
    }
    console.log(`结论：${stage.decision} —— ${stage.reason}`)
    if (stage.rollback) {
      const drill = stage.rollback
      console.log(
        `回滚演练：${drill.fromPercent}% → ${drill.toPercent}%，耗时 ${drill.elapsedMinutes} 分钟（SLA ≤${ROLLBACK_SLA_MINUTES} 分钟，${drill.withinSla ? '达标' : '超标'}），回滚后 treatment=${drill.treatmentAfterRollback}`,
      )
      for (const step of drill.steps) console.log(`  · ${step}`)
    }
  }

  console.log('\n── 汇总 ──')
  console.log(`三档演练：${report.stages.map((s) => `${s.percent}%→${s.decision}`).join(' / ')}`)
  const drill = report.stages.find((s) => s.rollback)?.rollback ?? null
  console.log(
    drill
      ? `回滚演练结果：第 ${report.stages.find((s) => s.rollback)?.rollbackDay} 天触发，耗时 ${drill.elapsedMinutes} 分钟，${drill.withinSla ? '满足 ≤5 分钟 SLA' : '超出 SLA'}`
      : '回滚演练结果：本轮未触发回滚',
  )
  console.log(report.note)
  if (!report.passed) {
    console.error(`灰度仿真未通过：${report.problems.join('；')}`)
    process.exitCode = 1
  } else {
    console.log('灰度仿真门禁：通过')
  }
}

main()
