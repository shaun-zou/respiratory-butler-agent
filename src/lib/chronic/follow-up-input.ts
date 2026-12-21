/**
 * DATA-01 首批：随访所需的治疗夜输入窗（14 晚口径，与 M1 周报/个人基线一致）。
 *
 * 只回答「有没有可用样本、够不够、被哪些 DQ 挡掉」，不计算指标、不出结论、不做个体判断：
 * - 窗口固定沿用 `DEFAULT_WINDOW_NIGHTS`（14 晚），不改周报与个人基线的回退/标注；
 * - 只统计 A/B 级夜，C/D 级不参与（AC-12），并如实给出被排除晚数；
 * - 无样本返回 `no_sample`、全为 C/D 返回 `dq_limited`、有效晚数不足返回
 *   `insufficient_sample`；缺失一律用 null/计数表达，不写 0 冒充。
 */

import { sql } from 'drizzle-orm'
import type { Db } from '@/lib/db/client'
import { DEFAULT_WINDOW_NIGHTS } from '@/lib/rules/baseline'
import type { DataQuality } from '@/lib/types'

/** 随访输入窗沿用 M1 的 14 晚口径（唯一来源 rules/baseline） */
export const FOLLOW_UP_WINDOW_NIGHTS = DEFAULT_WINDOW_NIGHTS

export type FollowUpSampleStatus = 'ok' | 'insufficient_sample' | 'dq_limited' | 'no_sample'

export interface FollowUpNightSummary {
  nightDate: string
  quality: DataQuality
  /** A/B 级可参与随访小结；C/D 级不参与 */
  usable: boolean
}

export interface FollowUpWindow {
  /** 窗口大小（14） */
  windowNights: number
  /** 实际纳入窗口的治疗夜数（≤14） */
  sampledNights: number
  /** A/B 级晚数 */
  usableNights: number
  /** C/D 级晚数（不参与） */
  excludedNights: number
  /** 还差多少晚达到 14 晚有效样本 */
  nightsNeeded: number
  status: FollowUpSampleStatus
  /** 逐夜质量，按 nightDate 升序 */
  nights: FollowUpNightSummary[]
  qualityCounts: Record<DataQuality, number>
  /** 窗口起止；无样本时为 null，不用空串冒充 */
  range: { from: string; to: string } | null
}

const QUALITIES: readonly DataQuality[] = ['A', 'B', 'C', 'D']

function asQuality(value: unknown): DataQuality {
  const text = String(value ?? '')
  return (QUALITIES as readonly string[]).includes(text) ? (text as DataQuality) : 'D'
}

/**
 * 纯函数：把逐夜质量汇总为随访输入窗。
 *
 * @param nights 治疗夜（is_nap=false）与夜级质量；顺序无关
 */
export function summarizeFollowUpWindow(
  nights: Array<{ nightDate: string; quality: string }>,
  windowNights = FOLLOW_UP_WINDOW_NIGHTS,
): FollowUpWindow {
  const sorted = [...nights].sort((a, b) => a.nightDate.localeCompare(b.nightDate))
  const windowed = sorted.slice(-windowNights)
  const qualityCounts: Record<DataQuality, number> = { A: 0, B: 0, C: 0, D: 0 }
  let usableNights = 0
  let excludedNights = 0

  const summaries: FollowUpNightSummary[] = windowed.map((n) => {
    const quality = asQuality(n.quality)
    const usable = quality === 'A' || quality === 'B'
    qualityCounts[quality] += 1
    if (usable) usableNights += 1
    else excludedNights += 1
    return { nightDate: n.nightDate, quality, usable }
  })

  const status: FollowUpSampleStatus =
    summaries.length === 0
      ? 'no_sample'
      : usableNights === 0
        ? 'dq_limited'
        : usableNights < windowNights
          ? 'insufficient_sample'
          : 'ok'

  return {
    windowNights,
    sampledNights: summaries.length,
    usableNights,
    excludedNights,
    nightsNeeded: Math.max(0, windowNights - usableNights),
    status,
    nights: summaries,
    qualityCounts,
    range:
      summaries.length === 0
        ? null
        : { from: summaries[0]!.nightDate, to: summaries[summaries.length - 1]!.nightDate },
  }
}

export interface LoadFollowUpWindowOptions {
  userId: string
  /** 截止治疗夜（含）；缺省取库内最新一夜，便于测试固定窗口 */
  endNightDate?: string
  windowNights?: number
}

/**
 * 读取用户最近 14 个治疗夜的可用性。
 *
 * 多设备按用户聚合：同一治疗夜取最差质量（A/B/C/D 字典序即严重序），避免用单段高质量掩盖整夜问题。
 */
export async function loadFollowUpWindow(
  db: Db,
  opts: LoadFollowUpWindowOptions,
): Promise<FollowUpWindow> {
  if (typeof opts.userId !== 'string' || opts.userId.trim() === '') {
    throw new Error('userId 不能为空')
  }
  const endFilter =
    opts.endNightDate === undefined
      ? sql``
      : sql` and s.night_date <= ${opts.endNightDate}`

  const rows = await db.execute(sql`
    select s.night_date as night_date, max(s.quality) as quality
    from telemetry_segments s
    join devices d on d.device_sn = s.device_sn
    where d.user_id = ${opts.userId} and s.is_nap = false${endFilter}
    group by s.night_date
    order by s.night_date desc
  `)

  const nights = rows.rows.map((r) => {
    const row = r as { night_date: unknown; quality: unknown }
    return { nightDate: String(row.night_date), quality: String(row.quality) }
  })

  return summarizeFollowUpWindow(nights, opts.windowNights ?? FOLLOW_UP_WINDOW_NIGHTS)
}
