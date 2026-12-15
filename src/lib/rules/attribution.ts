/**
 * 归因引擎（T2-9，FR-RPT-02，AC-28）。
 *
 * 只陈述、不下因果定论；每条归因必须标注数据范围与样本晚数；
 * 样本 <3 晚时只陈述不归因。
 */

export interface NightValue {
  nightDate: string
  value: number
}

export interface AttributionInput {
  metric: string
  values: NightValue[]
  /** 同期伴随的另一指标，用于「伴随」而非「导致」的表述 */
  concurrent?: { label: string; values: NightValue[] }
  /** 归因所需的最少样本晚数；缺省 3 晚（周报等场景可要求更严） */
  minSampleNights?: number
}

export interface Attribution {
  /** 是否构成归因（样本不足时为 false） */
  isAttribution: boolean
  statement: string
  dataRange: { from: string; to: string }
  sampleNights: number
}

export const MIN_SAMPLE_NIGHTS = 3

/** 因果类措辞：归因里一律不得出现 */
export const CAUSAL_TERMS = ['导致', '造成', '引起', '因为', '所以', '因此', '由于', '使得'] as const

function range(values: NightValue[]): { from: string; to: string } {
  const sorted = [...values].sort((a, b) => a.nightDate.localeCompare(b.nightDate))
  return { from: sorted[0]!.nightDate, to: sorted[sorted.length - 1]!.nightDate }
}

function fmt(r: { from: string; to: string }): string {
  return r.from === r.to ? r.from : `${r.from} 至 ${r.to}`
}

function average(values: NightValue[]): number {
  return values.reduce((a, v) => a + v.value, 0) / values.length
}

function round1(v: number): number {
  return Math.round(v * 10) / 10
}

/**
 * 生成归因陈述。
 *
 * 样本 <3 晚：只陈述数值，不给归因。
 * 样本 ≥3 晚：按前后半段对比给「同期变化」陈述，不下因果定论。
 */
export function attribute(input: AttributionInput): Attribution {
  const values = input.values.filter((v) => Number.isFinite(v.value))
  const sampleNights = values.length
  const minSample = input.minSampleNights ?? MIN_SAMPLE_NIGHTS

  if (sampleNights === 0) {
    return {
      isAttribution: false,
      statement: `暂无${input.metric}数据。`,
      dataRange: { from: '', to: '' },
      sampleNights: 0,
    }
  }

  const r = range(values)

  if (sampleNights < minSample) {
    return {
      isAttribution: false,
      statement: `${fmt(r)} 共 ${sampleNights} 晚，${input.metric} 平均 ${round1(average(values))}；样本不足 ${minSample} 晚，只陈述不归因。`,
      dataRange: r,
      sampleNights,
    }
  }

  const sorted = [...values].sort((a, b) => a.nightDate.localeCompare(b.nightDate))
  const half = Math.floor(sorted.length / 2)
  const earlier = sorted.slice(0, half)
  const later = sorted.slice(sorted.length - half)
  const before = round1(average(earlier))
  const after = round1(average(later))

  let statement = `${fmt(r)} 共 ${sampleNights} 晚，${input.metric} 前半段平均 ${before}、后半段平均 ${after}。`

  if (input.concurrent && input.concurrent.values.length >= MIN_SAMPLE_NIGHTS) {
    const cr = range(input.concurrent.values)
    const cSorted = [...input.concurrent.values].sort((a, b) => a.nightDate.localeCompare(b.nightDate))
    const cHalf = Math.floor(cSorted.length / 2)
    const cBefore = round1(average(cSorted.slice(0, cHalf)))
    const cAfter = round1(average(cSorted.slice(cSorted.length - cHalf)))
    statement += `同期${input.concurrent.label}前半段平均 ${cBefore}、后半段平均 ${cAfter}（${fmt(cr)}，${input.concurrent.values.length} 晚）。`
  }

  statement += '这是同期变化，不是因果结论。'

  return { isAttribution: true, statement, dataRange: r, sampleNights }
}

/** 校验归因文本不含因果措辞 */
export function hasCausalTerm(text: string): boolean {
  return CAUSAL_TERMS.some((t) => text.includes(t))
}
