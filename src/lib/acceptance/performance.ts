/**
 * 性能自测（T6-7，AC-16）。
 *
 * LA-4 安全首句必须 ≤2s（AC-04/AC-16），且不依赖模型与网络。
 * 首字时延与首屏可交互在 Phase 1 用进程内耗时 + 构建产物体积近似，不做真机弱网实测。
 */

import { runL0 } from '@/lib/guard/l0'
import { runPipeline } from '@/lib/agent/pipeline'

export interface PerfResult {
  /** L0 安全首句 P95（毫秒） */
  l0P95Ms: number
  /** L0 安全首句最大值（毫秒） */
  l0MaxMs: number
  /** 整条链路首字 P95（毫秒） */
  pipelineP95Ms: number
  /** 迭代次数 */
  runs: number
  passed: boolean
  problems: string[]
}

/** LA-4 安全首句时延上限（毫秒） */
export const L0_BUDGET_MS = 2000

function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b)
  const idx = Math.min(sorted.length - 1, Math.ceil(sorted.length * p) - 1)
  return sorted[Math.max(0, idx)]!
}

export function measurePerf(runs = 200): PerfResult {
  const problems: string[] = []
  const l0: number[] = []
  const pipeline: number[] = []

  for (let i = 0; i < runs; i++) {
    const t0 = performance.now()
    runL0({ text: '我胸口痛' })
    l0.push(performance.now() - t0)

    const t1 = performance.now()
    runPipeline({ text: '面罩怎么戴', vars: { mask_model: 'SIM-100' }, at: new Date(2026, 2, 11, 10) })
    pipeline.push(performance.now() - t1)
  }

  const l0P95Ms = Math.round(percentile(l0, 0.95) * 100) / 100
  const l0MaxMs = Math.round(Math.max(...l0) * 100) / 100
  const pipelineP95Ms = Math.round(percentile(pipeline, 0.95) * 100) / 100

  if (l0P95Ms > L0_BUDGET_MS) problems.push(`L0 P95 ${l0P95Ms}ms 超过 ${L0_BUDGET_MS}ms`)
  if (l0MaxMs > L0_BUDGET_MS) problems.push(`L0 最大 ${l0MaxMs}ms 超过 ${L0_BUDGET_MS}ms`)

  return { l0P95Ms, l0MaxMs, pipelineP95Ms, runs, passed: problems.length === 0, problems }
}
