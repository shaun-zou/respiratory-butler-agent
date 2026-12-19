import { NextResponse } from 'next/server'
import {
  AVAILABILITY_TARGET,
  DQ_A_TARGET,
  buildDqFixtures,
  buildReadinessReport,
  describeFixture,
} from '@/lib/telemetry/fixtures'
import {
  MATRIX_ASSUMPTIONS,
  MATRIX_CONFIRMED,
  MATRIX_SOURCE,
  capabilityRows,
} from '@/lib/telemetry/capability-matrix'

/** DR-01~08 最小闭环状态：模拟验收集 + 六类异常夹具 + 模拟能力矩阵 */
export async function GET() {
  const { summary } = buildReadinessReport()
  return NextResponse.json({
    source: MATRIX_SOURCE,
    confirmed: MATRIX_CONFIRMED,
    targets: { availability: AVAILABILITY_TARGET, dqA: DQ_A_TARGET, cutoffHour: summary.cutoffHour },
    acceptance: summary,
    fixtures: buildDqFixtures().map(describeFixture),
    matrix: capabilityRows(),
    assumptions: MATRIX_ASSUMPTIONS,
  })
}
