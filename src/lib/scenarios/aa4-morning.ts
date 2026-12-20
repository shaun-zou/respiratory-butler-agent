/**
 * AA-4 晨间摘要解读与追问（FR-RPT-01，AC-09/AC-12/AC-14）。
 *
 * 3 个核心指标 + 1 句结论 + 1 条当日建议 + 一键追问；全篇 ≤5 行。
 * 数据缺失 / 未使用 / 设备离线三类分支各有兜底文案；无数据时不出 0 值（缺失即沉默）。
 * 所有数值直接取自规则引擎算好的 NightMetrics，不在此处重算（AC-09 三处同源）。
 */

import { GRADE_LABEL, type ConclusionGrade, type DataQuality } from '@/lib/types'
import { formatUsage, type NightMetrics } from '@/lib/rules/metrics'
import { gradeNight, type GradeReason } from '@/lib/rules/grade'
import { assessSilence, type SilenceResult } from '@/lib/rules/silence'
import type { Baseline } from '@/lib/rules/baseline'
import type { Maybe } from '@/lib/telemetry/fields'
import { DEFAULT_THRESHOLDS, type Thresholds } from '@/lib/rules/thresholds'
import { decideSpo2Link, type Spo2LinkDecision, type Spo2LinkHistoryEntry } from '@/lib/rules/spo2-link'

export type MorningBranch = 'normal' | 'data_missing' | 'not_used' | 'device_offline' | 'not_reported'

export interface MorningInput {
  nightDate: string
  /** 该夜指标；无记录时为 null */
  metrics: NightMetrics | null
  /** 是否有段上报（区分「未使用」与「质量不足」） */
  hasSegments?: boolean
  deviceOffline?: boolean
  noReport24h?: boolean
  fieldMissing?: boolean
  timestampAnomaly?: boolean
  gapOver30min?: boolean
  /** 仅测试/场景注入用；正常链路由 metrics.spo2LowMinutes 提供（DATA-02） */
  spo2LowMinutes?: Maybe<number>
  /** 摘要生成时刻：用于 RE-02 区分夜间只落库与日间联动；缺省不出联动结论 */
  at?: Date
  /** BE-02：真实设备序列号（去重键与多设备隔离）；缺省按本地单设备处理 */
  deviceSn?: string | null
  /** BE-02：同一设备同一治疗夜已触达的联动记录（跨请求去重） */
  spo2LinkHistory?: readonly Spo2LinkHistoryEntry[]
  ahiBaseline?: Baseline | null
  leakBaseline?: Baseline | null
  consecutiveHighAhiNights?: number
  consecutiveLeakNights?: number
  complianceOk?: boolean
  /** B 级数据标注用的样本晚数 */
  sampleNights?: number
  ruleVersion?: string
  thresholds?: Thresholds
}

export interface MorningMetricRow {
  key: 'usage' | 'ahi' | 'leak'
  label: string
  /** 无有效数据时为 null，绝不填 0 */
  value: string | null
  available: boolean
  /** 溯源字段（FD 编号对应的字段名） */
  field: string
}

export interface MorningTrace {
  fields: string[]
  range: { from: string; to: string }
  sampleNights: number
  ruleVersion: string
  quality: DataQuality | null
  /** 口径标注（与 SA-2 同源） */
  caliberNote: string
}

export interface MorningSummary {
  branch: MorningBranch
  nightDate: string
  metrics: MorningMetricRow[]
  /** C/D 级与缺失分支不出结论 */
  conclusion: string | null
  advice: string
  followUps: string[]
  /** 全篇行（≤5 行） */
  lines: string[]
  grade: ConclusionGrade | null
  /** 分档依据（D/C 级为空） */
  reasons: GradeReason[]
  quality: DataQuality | null
  silence: SilenceResult | null
  /** RE-02 血氧日间联动判定；未传 at 或数据被静默时为 null */
  spo2Link: Spo2LinkDecision | null
  trace: MorningTrace
  ruleVersion: string
}

export const CALIBER_NOTE = '数据来自你的设备记录，可能与医院睡眠监测口径存在差异。'
export const MAX_MORNING_LINES = 5
/** 个人基线窗口：近 14 天（FR-RPT-05） */
export const MORNING_SAMPLE_WINDOW_NIGHTS = 14

/**
 * 样本晚数：窗口内 A/B 级夜数。
 * PRD EX-03 / PG-02：B 级在结论前标注「基于 N 晚样本」，C/D 不参与样本统计。
 */
export function sampleNightsOf(nights: ReadonlyArray<NightMetrics>): number {
  return nights.filter((n) => n.quality === 'A' || n.quality === 'B').length
}

/** D 级显示「未上报」，其余缺失显示「无有效数据」（PRD 附录页面清单 / 异常矩阵 EX-05） */
export function missingMetricText(branch: MorningBranch): string {
  return branch === 'not_reported' ? '未上报' : '无有效数据'
}

const ADVICE: Record<ConclusionGrade, string> = {
  GOOD: '今晚保持现在的佩戴方式就好。',
  WATCH: '今晚戴机前先把面罩贴合检查一遍。',
  ACTION: '建议尽快联系服务商或到睡眠门诊复诊。',
}

function emptyRows(): MorningMetricRow[] {
  return [
    { key: 'usage', label: '使用时长', value: null, available: false, field: 'usageMinutes' },
    { key: 'ahi', label: 'AHI', value: null, available: false, field: 'ahi' },
    { key: 'leak', label: '漏气', value: null, available: false, field: 'leakP95' },
  ]
}

export function buildMorningSummary(input: MorningInput): MorningSummary {
  const th = input.thresholds ?? DEFAULT_THRESHOLDS
  const ruleVersion = input.ruleVersion ?? 'v1'
  const m = input.metrics
  const quality = m?.quality ?? null

  const silence = assessSilence({
    quality: m?.quality ?? 'D',
    hasSegments: input.hasSegments ?? (m?.segmentCount ?? 0) > 0,
    noReport24h: input.noReport24h,
    gapOver30min: input.gapOver30min,
    fieldMissing: input.fieldMissing,
    timestampAnomaly: input.timestampAnomaly,
    deviceOffline: input.deviceOffline,
  })

  const trace: MorningTrace = {
    fields: [],
    range: { from: input.nightDate, to: input.nightDate },
    sampleNights: 0,
    ruleVersion,
    quality,
    caliberNote: CALIBER_NOTE,
  }

  if (silence.silent) {
    const notReported = quality === 'D' && silence.category === 'quality'
    const branch: MorningBranch = notReported
      ? 'not_reported'
      : silence.category === 'connection'
        ? 'device_offline'
        : silence.category === 'wearing'
          ? 'not_used'
          : 'data_missing'
    const reasonText = notReported ? '昨夜数据未上报。' : silence.text

    return {
      branch,
      nightDate: input.nightDate,
      metrics: emptyRows(),
      conclusion: null,
      advice: silence.actions[0] ?? '联系服务商检查设备',
      followUps: ['怎么检查设备连接', '昨晚的数据什么时候能补上'],
      lines: [`昨夜（${input.nightDate}）`, reasonText, `下一步：${silence.actions.join('；')}`],
      grade: null,
      reasons: [],
      quality,
      silence,
      spo2Link: null,
      trace,
      ruleVersion,
    }
  }

  const rows: MorningMetricRow[] = [
    {
      key: 'usage',
      label: '使用时长',
      value: formatUsage(m!.usageMinutes),
      available: true,
      field: 'usageMinutes',
    },
    {
      key: 'ahi',
      label: 'AHI',
      value: m!.ahi === null ? null : String(m!.ahi),
      available: m!.ahi !== null,
      field: 'ahi',
    },
    {
      key: 'leak',
      label: '漏气',
      value: m!.leakP95 === null ? null : `${m!.leakP95} L/min`,
      available: m!.leakP95 !== null,
      field: 'leakP95',
    },
  ]

  const spo2LowMinutes = input.spo2LowMinutes ?? m!.spo2LowMinutes ?? null

  // RE-02：次日摘要按 88% / 12 分钟联动；夜间请求只落库，缺数据不出结论
  const spo2Link: Spo2LinkDecision | null = input.at
    ? decideSpo2Link({
        nightDate: input.nightDate,
        spo2LowMinutes,
        at: input.at,
        channel: 'morning_digest',
        deviceSn: input.deviceSn ?? null,
        history: input.spo2LinkHistory,
        thresholds: th,
      })
    : null

  const graded = gradeNight({
    usageMinutes: m!.usageMinutes,
    adherenceOk: m!.adherenceOk,
    ahi: m!.ahi,
    leakP95: m!.leakP95,
    spo2LowMinutes,
    quality: m!.quality,
    ahiBaseline: input.ahiBaseline,
    leakBaseline: input.leakBaseline,
    consecutiveHighAhiNights: input.consecutiveHighAhiNights,
    consecutiveLeakNights: input.consecutiveLeakNights,
    complianceOk: input.complianceOk,
    thresholds: th,
  })

  const grade = graded.grade
  const conclusion = grade === null ? null : `结论：${GRADE_LABEL[grade]}`
  const advice = grade === null ? '今晚先按设备提示检查面罩和管路。' : ADVICE[grade]
  const sampleNights = input.sampleNights ?? 0

  const followUps = ['AHI 是什么意思']
  if (m!.leakP95 !== null) followUps.push('昨晚漏气为什么偏高')
  followUps.push('这周趋势怎么样')

  const metricLine = rows
    .map((r) => `${r.label} ${r.value ?? '无有效数据'}`)
    .join('｜')

  const lines = [
    `昨夜（${input.nightDate}）`,
    metricLine,
    conclusion ?? '结论：数据不完整，不出结论',
    `今日建议：${advice}`,
    m!.quality === 'B'
      ? `样本 ${sampleNights} 晚，数据仅供趋势参考`
      : '数据完整，可作为趋势参考',
  ].slice(0, MAX_MORNING_LINES)

  return {
    branch: 'normal',
    nightDate: input.nightDate,
    metrics: rows,
    conclusion,
    advice,
    followUps,
    lines,
    grade,
    reasons: graded.reasons,
    quality,
    silence: null,
    spo2Link,
    trace: {
      ...trace,
      fields: rows.filter((r) => r.available).map((r) => r.field),
      sampleNights,
    },
    ruleVersion,
  }
}
