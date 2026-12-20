/**
 * 遥测模拟器：按「特征配方」生成一晚数据。
 *
 * 用途：STAGE-0 种子数据、STAGE-6 故障注入、Phase 2 接入真实设备后转为回归夹具。
 * 全部随机量由种子决定，可复现。
 */

import { resolveNight } from '@/lib/rules/night'
import { applyCapabilityMask } from '@/lib/telemetry/capability-matrix'
import {
  PARSE_ERROR,
  UNSUPPORTED,
  type DeviceMode,
  type PositionShare,
  type SourceChannel,
  type Spo2Sample,
  type TelemetrySegment,
} from '@/lib/telemetry/fields'

export type NightKind =
  | 'normal'
  | 'leak'
  | 'disconnect'
  | 'backfill'
  | 'dirty'
  | 'short'
  | 'unsupported'

export interface NightRecipe {
  kind: NightKind
  /** 治疗夜标识（开始日），格式 YYYY-MM-DD */
  nightDate: string
  deviceSn: string
  model?: string
  firmware?: string
  mode?: DeviceMode
  channel?: SourceChannel
  /** 随机种子，缺省由 nightDate + deviceSn 派生 */
  seed?: number
  /**
   * 血氧原始样本画像（DATA-02）：
   * - normal：整夜样本均不低于 88%；
   * - low：第 1 段中段出现 14 分钟 85%–87.5% 的低氧样本，整夜累计 ≥12 分钟。
   */
  spo2Profile?: 'normal' | 'low'
}

/** 确定性伪随机（mulberry32） */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function hashSeed(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

function jitter(rnd: () => number, base: number, pct: number): number {
  return base * (1 + (rnd() * 2 - 1) * pct)
}

function round1(v: number): number {
  return Math.round(v * 10) / 10
}

function at(nightDate: string, dayOffset: number, hour: number, minute = 0): Date {
  const [y, m, d] = nightDate.split('-').map(Number)
  return new Date(y!, m! - 1, d! + dayOffset, hour, minute, 0, 0)
}

function basePosition(rnd: () => number): PositionShare {
  const supine = 0.45 + rnd() * 0.2
  const lateral = 0.35 + rnd() * 0.15
  const prone = 0.05 + rnd() * 0.05
  const upright = Math.max(0, 1 - supine - lateral - prone)
  return {
    supine: round1(supine),
    lateral: round1(lateral),
    prone: round1(prone),
    upright: round1(upright),
  }
}

interface SegmentSpec {
  start: Date
  end: Date
  usage: number
  ahi: number
  leakMedian: number
  leakP95: number
  pressureAvg: number
  pressureP95: number
  completeness: number
}

/**
 * 生成段内原始血氧分钟样本（DATA-02）。
 *
 * 使用独立种子，避免改变既有指标（AHI/漏气/压力）的随机序列，保证种子与历史结果可复现。
 */
function buildSpo2Samples(spec: SegmentSpec, recipe: NightRecipe, segmentNo: number): Spo2Sample[] {
  const profile = recipe.spo2Profile ?? 'normal'
  const totalMinutes = Math.max(
    0,
    Math.min(24 * 60, Math.round((spec.end.getTime() - spec.start.getTime()) / 60000)),
  )
  if (totalMinutes === 0) return []

  const rnd = mulberry32(hashSeed(`${recipe.deviceSn}|${recipe.nightDate}|${segmentNo}|spo2|${profile}`))
  // 低氧窗口只放在第 1 段中段，持续 14 分钟，整夜累计 ≥12 分钟
  const dipStart = Math.floor(totalMinutes * 0.4)
  const dipMinutes = 14
  const samples: Spo2Sample[] = []
  for (let i = 0; i < totalMinutes; i += 1) {
    let value = 96 + (rnd() * 3 - 1.5)
    if (profile === 'low' && segmentNo === 1 && i >= dipStart && i < dipStart + dipMinutes) {
      // 严格低于 88%，且留出边界余量
      value = 85 + rnd() * 2.5
    }
    samples.push({
      at: new Date(spec.start.getTime() + i * 60000),
      spo2: round1(Math.min(100, Math.max(70, value))),
    })
  }
  return samples
}

/** 注入一个解析失败样本：整夜低氧分钟不出数值（D 级夹具用） */
function injectSpo2ParseError(seg: TelemetrySegment): TelemetrySegment {
  const samples = seg.spo2Samples
  if (!samples || samples.length === 0) return seg
  const target = Math.floor(samples.length / 2)
  return {
    ...seg,
    spo2Samples: samples.map((s, i) => (i === target ? { ...s, spo2: PARSE_ERROR } : s)),
  }
}

function makeSegment(
  spec: SegmentSpec,
  recipe: NightRecipe,
  segmentNo: number,
  rnd: () => number,
  overrides: Partial<TelemetrySegment> = {},
): TelemetrySegment {
  const spo2Samples = buildSpo2Samples(spec, recipe, segmentNo)
  let spo2Avg: number = round1(jitter(rnd, 95, 0.01))
  let spo2Min: number = round1(jitter(rnd, 90, 0.02))
  // 低氧画像：聚合值跟随原始样本，保证 spo2Min ≤ spo2Avg（数值自洽）
  if (recipe.spo2Profile === 'low' && segmentNo === 1 && spo2Samples.length > 0) {
    const values = spo2Samples
      .map((s) => s.spo2)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
    if (values.length > 0) {
      spo2Min = round1(Math.min(...values))
      spo2Avg = round1(values.reduce((acc, v) => acc + v, 0) / values.length)
    }
  }

  const seg: TelemetrySegment = {
    deviceSn: recipe.deviceSn,
    model: recipe.model ?? 'SIM-100',
    firmware: recipe.firmware ?? '1.4.2',
    nightDate: recipe.nightDate,
    segmentNo,
    startTs: spec.start,
    endTs: spec.end,
    usageMinutes: Math.round(spec.usage),
    eventIndex: round1(spec.ahi),
    leakMedian: round1(spec.leakMedian),
    leakP95: round1(spec.leakP95),
    pressureAvg: round1(spec.pressureAvg),
    pressureP95: round1(spec.pressureP95),
    mode: recipe.mode ?? 'APAP',
    alarmCodes: [],
    spo2Avg,
    spo2Min,
    spo2Samples,
    hrAvg: Math.round(jitter(rnd, 62, 0.05)),
    position: basePosition(rnd),
    dataCompleteness: spec.completeness,
    clockDriftSeconds: Math.round((rnd() * 2 - 1) * 20),
    sourceChannel: recipe.channel ?? 'cloud',
    ingestedAt: new Date(spec.end.getTime() + 30 * 60 * 1000),
    ...overrides,
  }
  // 机型能力矩阵（DR-02）：不支持的能力一律 unsupported，不用 0 冒充
  return applyCapabilityMask(seg, recipe.model ?? seg.model)
}

/**
 * 生成一晚遥测段。
 * 所有配方都保证段落在治疗夜窗口内（DR-04）。
 */
export function simulateNight(recipe: NightRecipe): TelemetrySegment[] {
  const seed = recipe.seed ?? hashSeed(`${recipe.deviceSn}|${recipe.nightDate}|${recipe.kind}`)
  const rnd = mulberry32(seed)

  // 默认：22:30 入睡，06:00 摘机，中间切 3 段
  const specs: SegmentSpec[] = [
    {
      start: at(recipe.nightDate, 0, 22, 30),
      end: at(recipe.nightDate, 1, 1, 0),
      usage: jitter(rnd, 150, 0.05),
      ahi: jitter(rnd, 4.2, 0.15),
      leakMedian: jitter(rnd, 12, 0.1),
      leakP95: jitter(rnd, 18, 0.1),
      pressureAvg: jitter(rnd, 10, 0.03),
      pressureP95: jitter(rnd, 12, 0.03),
      completeness: 1,
    },
    {
      start: at(recipe.nightDate, 1, 1, 0),
      end: at(recipe.nightDate, 1, 3, 30),
      usage: jitter(rnd, 150, 0.05),
      ahi: jitter(rnd, 4.0, 0.15),
      leakMedian: jitter(rnd, 13, 0.1),
      leakP95: jitter(rnd, 19, 0.1),
      pressureAvg: jitter(rnd, 10.2, 0.03),
      pressureP95: jitter(rnd, 12.4, 0.03),
      completeness: 1,
    },
    {
      start: at(recipe.nightDate, 1, 3, 30),
      end: at(recipe.nightDate, 1, 6, 0),
      usage: jitter(rnd, 150, 0.05),
      ahi: jitter(rnd, 3.8, 0.15),
      leakMedian: jitter(rnd, 12, 0.1),
      leakP95: jitter(rnd, 17, 0.1),
      pressureAvg: jitter(rnd, 9.8, 0.03),
      pressureP95: jitter(rnd, 11.8, 0.03),
      completeness: 1,
    },
  ]

  switch (recipe.kind) {
    case 'normal':
      return specs.map((s, i) => makeSegment(s, recipe, i + 1, rnd))

    case 'leak': {
      // 漏气夜：后两段漏气显著升高
      const out = specs.map((s, i) => makeSegment(s, recipe, i + 1, rnd))
      out[1] = { ...out[1]!, leakMedian: round1(jitter(rnd, 26, 0.05)), leakP95: round1(jitter(rnd, 38, 0.05)) }
      out[2] = { ...out[2]!, leakMedian: round1(jitter(rnd, 28, 0.05)), leakP95: round1(jitter(rnd, 42, 0.05)) }
      return out
    }

    case 'disconnect': {
      // 断连夜：第二段缺失，形成 >2h 空档
      const first = makeSegment(specs[0]!, recipe, 1, rnd)
      const third = makeSegment(
        { ...specs[2]!, start: at(recipe.nightDate, 1, 4, 30) },
        recipe,
        3,
        rnd,
      )
      return [first, third]
    }

    case 'backfill': {
      // 补传夜：上报时间比结束时间晚 3 天
      return specs.map((s, i) => {
        const seg = makeSegment(s, recipe, i + 1, rnd)
        return { ...seg, ingestedAt: new Date(seg.endTs.getTime() + 3 * 24 * 3600 * 1000) }
      })
    }

    case 'dirty': {
      // 脏夜：时钟漂移 + 解析失败 + 数值不自洽
      const first = makeSegment(specs[0]!, recipe, 1, rnd, { clockDriftSeconds: 360 })
      const second = injectSpo2ParseError(
        makeSegment(specs[1]!, recipe, 2, rnd, { leakP95: PARSE_ERROR }),
      )
      const third = makeSegment(specs[2]!, recipe, 3, rnd, { pressureP95: 8, pressureAvg: 11 })
      return [first, second, third]
    }

    case 'short': {
      // 样本不足夜：总时长 < 120 分钟
      const spec: SegmentSpec = {
        ...specs[0]!,
        start: at(recipe.nightDate, 0, 23, 30),
        end: at(recipe.nightDate, 1, 0, 50),
        usage: 75,
      }
      return [makeSegment(spec, recipe, 1, rnd)]
    }

    case 'unsupported': {
      // 机型不支持：漏气、血氧、体位均不可用
      return specs.map((s, i) =>
        makeSegment(s, recipe, i + 1, rnd, {
          leakMedian: UNSUPPORTED,
          leakP95: UNSUPPORTED,
          spo2Avg: UNSUPPORTED,
          spo2Min: UNSUPPORTED,
          spo2Samples: undefined,
          hrAvg: UNSUPPORTED,
          position: UNSUPPORTED,
        }),
      )
    }
  }
}

/** 生成一段白天补觉（不并入当夜达标判定） */
export function simulateNap(nightDate: string, deviceSn: string, seed = 1): TelemetrySegment {
  const rnd = mulberry32(seed)
  const start = at(nightDate, 1, 14, 0)
  const end = at(nightDate, 1, 15, 10)
  const seg = makeSegment(
    {
      start,
      end,
      usage: 65,
      ahi: 5.1,
      leakMedian: 14,
      leakP95: 21,
      pressureAvg: 10.4,
      pressureP95: 12.6,
      completeness: 1,
    },
    { kind: 'normal', nightDate, deviceSn },
    1,
    rnd,
  )
  // 归夜结果：14:00 落在补觉窗口
  const r = resolveNight(start)
  return { ...seg, nightDate: r.nightDate, isNap: true }
}
