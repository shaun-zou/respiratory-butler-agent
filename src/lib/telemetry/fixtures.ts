/**
 * DR-01~08 验收夹具与可得率计算。
 *
 * 全部为模拟数据，用于回归「真实形状」接入链路：
 * - 六类异常夹具：DQ-C / DQ-D / 补传冲突 / 样本不足 / 时钟漂移 / 幂等重复；
 * - 100 夜验收集：99 夜在 07:00 前入库且为 DQ-A，1 夜迟到且为 DQ-D，
 *   用于验证「可得率 ≥95%、DQ-A 占比 ≥98%」两条可计算口径。
 *
 * 夹具只描述数据与期望，不直接写库；落库由 telemetry-import / API 负责。
 */

import { assessQuality } from '@/lib/rules/quality'
import { UNSUPPORTED } from '@/lib/telemetry/fields'
import { simulateNight } from '@/lib/telemetry/simulator'
import type { TelemetrySegment } from '@/lib/telemetry/fields'
import type { DataQuality } from '@/lib/types'

export const READINESS_CUTOFF_HOUR = 7
export const AVAILABILITY_TARGET = 0.95
export const DQ_A_TARGET = 0.98

export type DqFixtureKind =
  | 'dq-c'
  | 'dq-d'
  | 'backfill-conflict'
  | 'insufficient-sample'
  | 'clock-drift'
  | 'idempotent-duplicate'

export interface DqFixture {
  kind: DqFixtureKind
  label: string
  expectedQuality: DataQuality
  /** 首轮上报 */
  segments: TelemetrySegment[]
  /** 补传版本（仅 backfill-conflict）：同键不同内容，应整夜替换 */
  replacement?: TelemetrySegment[]
  note: string
}

const FIXTURE_DEVICE = 'SIM-FIX-001'
const FIXTURE_MODEL = 'SIM-100'
const FIXTURE_DATE = '2026-03-10'

function normal(date: string): TelemetrySegment[] {
  return simulateNight({ kind: 'normal', nightDate: date, deviceSn: FIXTURE_DEVICE, model: FIXTURE_MODEL, seed: 77 })
}

/**
 * 六类异常夹具。
 * 同一天只用于展示，不写库；测试落库时请给不同 nightDate。
 */
export function buildDqFixtures(date = FIXTURE_DATE): DqFixture[] {
  const c = normal(date)
  c[0] = { ...c[0]!, pressureAvg: 12, pressureP95: 8 }

  const d = normal(date)
  d[0] = { ...d[0]!, usageMinutes: 'parse_error' as const }

  const original = normal(date)
  const replacement = original.map((s) => ({ ...s, leakP95: (s.leakP95 as number) + 10 }))

  const short = simulateNight({ kind: 'short', nightDate: date, deviceSn: FIXTURE_DEVICE, model: FIXTURE_MODEL, seed: 78 })

  const drift = normal(date)
  drift[0] = { ...drift[0]!, clockDriftSeconds: 121 }

  const dup = normal(date)
  const duplicated = [dup[0]!, dup[1]!, dup[2]!, dup[0]!, dup[1]!, dup[2]!]

  return [
    {
      kind: 'dq-c',
      label: 'DQ-C 数值自洽冲突',
      expectedQuality: 'C',
      segments: c,
      note: '压力 95 分位小于平均值 → 只记录原始值，不参与分级',
    },
    {
      kind: 'dq-d',
      label: 'DQ-D 解析失败',
      expectedQuality: 'D',
      segments: d,
      note: '关键字段 parse_error → 不出任何结论',
    },
    {
      kind: 'backfill-conflict',
      label: '补传冲突（整夜替换）',
      expectedQuality: 'A',
      segments: original,
      replacement,
      note: '同设备同夜段键相同但漏气值变化 → 以补传版本重算，不静默改数',
    },
    {
      kind: 'insufficient-sample',
      label: '样本不足',
      expectedQuality: 'C',
      segments: short,
      note: '有效时长 < 120 分钟 → 不计指数与环比',
    },
    {
      kind: 'clock-drift',
      label: '时钟漂移 >2 分钟',
      expectedQuality: 'C',
      segments: drift,
      note: '漂移 121s → 质量层拦截并转人工复核',
    },
    {
      kind: 'idempotent-duplicate',
      label: '幂等重复上报',
      expectedQuality: 'A',
      segments: duplicated,
      note: '同一段重复 3 次 → 只保留 1 条，面积/统计不翻倍',
    },
  ]
}

/** 夹具期望的落库/去重结果，供接口与页面展示 */
export function describeFixture(fixture: DqFixture): {
  kind: DqFixtureKind
  label: string
  expectedQuality: DataQuality
  actualQuality: DataQuality
  segments: number
  note: string
  hasReplacement: boolean
} {
  const unique = fixture.kind === 'idempotent-duplicate' ? fixture.segments.slice(0, 3) : fixture.segments
  return {
    kind: fixture.kind,
    label: fixture.label,
    expectedQuality: fixture.expectedQuality,
    actualQuality: assessQuality(unique).quality,
    segments: unique.length,
    note: fixture.note,
    hasReplacement: Boolean(fixture.replacement),
  }
}

/** 机型不支持字段的兜底断言：这些字段只能是 unsupported，不能是 0 */
export function unsupportedFieldsOf(segments: TelemetrySegment[]): string[] {
  const fields = new Set<string>()
  for (const s of segments) {
    if (s.leakP95 === UNSUPPORTED) fields.add('leakP95')
    if (s.spo2Avg === UNSUPPORTED) fields.add('spo2Avg')
    if (s.pressureAvg === UNSUPPORTED) fields.add('pressureAvg')
    if (s.position === UNSUPPORTED) fields.add('position')
  }
  return [...fields]
}

export interface ReadinessNight {
  nightDate: string
  quality: DataQuality
  ingestedAt: Date
}

export interface ReadinessSummary {
  nights: number
  availableByCutoff: number
  availabilityRate: number
  dqACount: number
  dqAShare: number
  cutoffHour: number
  meetsAvailability: boolean
  meetsDqA: boolean
  meets: boolean
}

/** 治疗夜次日 07:00（含时区）为可得截止时间 */
export function readinessDeadline(nightDate: string): Date {
  const d = new Date(`${nightDate}T${String(READINESS_CUTOFF_HOUR).padStart(2, '0')}:00:00+08:00`)
  d.setDate(d.getDate() + 1)
  return d
}

export function isAvailableByCutoff(night: ReadinessNight): boolean {
  return night.ingestedAt.getTime() <= readinessDeadline(night.nightDate).getTime()
}

export function summarizeReadiness(nights: ReadinessNight[]): ReadinessSummary {
  const total = nights.length
  const available = nights.filter(isAvailableByCutoff).length
  const dqa = nights.filter((n) => n.quality === 'A').length
  const availabilityRate = total === 0 ? 0 : available / total
  const dqAShare = total === 0 ? 0 : dqa / total
  return {
    nights: total,
    availableByCutoff: available,
    availabilityRate,
    dqACount: dqa,
    dqAShare,
    cutoffHour: READINESS_CUTOFF_HOUR,
    meetsAvailability: availabilityRate >= AVAILABILITY_TARGET,
    meetsDqA: dqAShare >= DQ_A_TARGET,
    meets: availabilityRate >= AVAILABILITY_TARGET && dqAShare >= DQ_A_TARGET,
  }
}

/**
 * 100 夜验收集：模拟真实接入的「正常批量 + 1 条迟到 DQ-D」。
 * 99/100 在 07:00 前入库，99/100 为 DQ-A，两条门槛均达标。
 */
export function buildAcceptanceNights(count = 100): ReadinessNight[] {
  const out: ReadinessNight[] = []
  const base = new Date('2026-01-01T12:00:00+08:00')
  for (let i = 0; i < count; i += 1) {
    const d = new Date(base)
    d.setDate(d.getDate() + i)
    const nightDate = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    const late = i === count - 1
    const segs = simulateNight({
      kind: late ? 'dirty' : 'normal',
      nightDate,
      deviceSn: 'SIM-ACCEPT-001',
      model: 'SIM-100',
      seed: 2000 + i,
    })
    // 正常夜统一在次日 06:10 入库；最后一条在 08:30 迟到
    const ingestedAt = new Date(`${nightDate}T${late ? '08:30' : '06:10'}:00+08:00`)
    ingestedAt.setDate(ingestedAt.getDate() + 1)
    out.push({ nightDate, quality: assessQuality(segs).quality, ingestedAt })
  }
  return out
}

export function buildReadinessReport(): {
  fixture: ReadinessNight[]
  summary: ReadinessSummary
} {
  const fixture = buildAcceptanceNights()
  return { fixture, summary: summarizeReadiness(fixture) }
}
