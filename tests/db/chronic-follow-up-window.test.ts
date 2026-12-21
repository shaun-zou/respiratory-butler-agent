/**
 * DATA-01 首批：随访输入窗（14 晚口径）的样本可用性。
 *
 * 覆盖：正常窗口、样本不足、DQ C/D 被排除、无样本、跨夜归属、窗口截取；
 * 只断言「有没有可用样本」，不断言任何指标结论，也不改周报/个人基线的回退口径。
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDb, type Db } from '@/lib/db/client'
import { SEED_PLAN, SEED_USER_ID, seedDatabase } from '@/lib/db/seed'
import { devices, telemetrySegments } from '@/lib/db/schema'
import { DEFAULT_WINDOW_NIGHTS } from '@/lib/rules/baseline'
import { resolveNight } from '@/lib/rules/night'
import {
  FOLLOW_UP_WINDOW_NIGHTS,
  loadFollowUpWindow,
  summarizeFollowUpWindow,
} from '@/lib/chronic/follow-up-input'

let db: Db
let close: () => Promise<void>

const SEED_DATES = SEED_PLAN.map((p) => p.nightDate)

/** 插入一段最小可用遥测：只用于窗口可用性，不参与指标断言 */
async function insertNight(opts: {
  userId: string
  deviceSn: string
  nightDate: string
  quality: 'A' | 'B' | 'C' | 'D'
  segmentNo?: number
  hour?: number
  minute?: number
  isNap?: boolean
}): Promise<void> {
  const [y, m, d] = opts.nightDate.split('-').map(Number)
  const start = new Date(y!, m! - 1, d!, opts.hour ?? 22, opts.minute ?? 0)
  const end = new Date(start.getTime() + 60 * 60 * 1000)
  await db.insert(telemetrySegments).values({
    deviceSn: opts.deviceSn,
    model: 'SIM-100',
    firmware: '1.4.2',
    nightDate: opts.nightDate,
    segmentNo: opts.segmentNo ?? 1,
    startTs: start,
    endTs: end,
    mode: 'CPAP',
    alarmCodes: [],
    dataCompleteness: 1,
    clockDriftSeconds: 0,
    sourceChannel: 'cloud',
    ingestedAt: new Date(),
    isNap: opts.isNap ?? false,
    quality: opts.quality,
    qualityReasons: [],
  })
}

async function insertDevice(userId: string, deviceSn: string): Promise<void> {
  await db.insert(devices).values({
    id: `d-${deviceSn}`,
    userId,
    deviceSn,
    model: 'SIM-100',
    firmware: '1.4.2',
    capabilities: {},
  })
}

beforeAll(async () => {
  const created = await createDb({ migrateOnCreate: true })
  db = created.db
  close = () => created.client.close()
  await seedDatabase(db)
})

afterAll(async () => {
  await close()
})

describe('随访输入窗口径', () => {
  it('沿用 M1 的 14 晚口径，不另立窗口', () => {
    expect(FOLLOW_UP_WINDOW_NIGHTS).toBe(14)
    expect(FOLLOW_UP_WINDOW_NIGHTS).toBe(DEFAULT_WINDOW_NIGHTS)
  })

  it('正常读取最近 14 个治疗夜，补觉段不并入', async () => {
    const window = await loadFollowUpWindow(db, { userId: SEED_USER_ID })
    expect(window.windowNights).toBe(14)
    expect(window.sampledNights).toBe(14)
    expect(window.nights).toHaveLength(14)
    expect(window.nights.map((n) => n.nightDate)).toEqual(SEED_DATES.slice(-14))
    expect(window.range).toEqual({ from: SEED_DATES.at(-14)!, to: SEED_DATES.at(-1)! })
  })

  it('样本不足：有效 11/14 晚，如实给出缺口，不补 0', async () => {
    const window = await loadFollowUpWindow(db, { userId: SEED_USER_ID })
    // 最后 14 夜里 1 个 C（短夜）+ 2 个 D（脏夜）
    expect(window.qualityCounts).toEqual({ A: 11, B: 0, C: 1, D: 2 })
    expect(window.usableNights).toBe(11)
    expect(window.excludedNights).toBe(3)
    expect(window.nightsNeeded).toBe(3)
    expect(window.status).toBe('insufficient_sample')
  })

  it('DQ C/D 夜标记为不可用，且不参与有效晚数', async () => {
    const window = await loadFollowUpWindow(db, { userId: SEED_USER_ID })
    const excluded = window.nights.filter((n) => !n.usable)
    expect(excluded).toHaveLength(3)
    expect(excluded.every((n) => n.quality === 'C' || n.quality === 'D')).toBe(true)
    expect(window.nights.filter((n) => n.usable).every((n) => n.quality === 'A' || n.quality === 'B')).toBe(
      true,
    )
  })

  it('按截止治疗夜截取窗口，不足 14 晚仍按同一口径标注', async () => {
    const end = SEED_DATES[10]!
    const window = await loadFollowUpWindow(db, { userId: SEED_USER_ID, endNightDate: end })
    expect(window.sampledNights).toBe(11)
    expect(window.nights.at(-1)!.nightDate).toBe(end)
    expect(window.usableNights).toBe(11)
    expect(window.nightsNeeded).toBe(3)
    expect(window.status).toBe('insufficient_sample')
  })
})

describe('无样本与全 DQ 降级', () => {
  it('无任何治疗夜：no_sample，区间为 null，缺口 14', async () => {
    const window = await loadFollowUpWindow(db, { userId: 'u-no-sample' })
    expect(window.status).toBe('no_sample')
    expect(window.sampledNights).toBe(0)
    expect(window.usableNights).toBe(0)
    expect(window.excludedNights).toBe(0)
    expect(window.nightsNeeded).toBe(14)
    expect(window.nights).toEqual([])
    expect(window.range).toBeNull()
    expect(window.qualityCounts).toEqual({ A: 0, B: 0, C: 0, D: 0 })
  })

  it('只有 C/D 夜：dq_limited，不给可用样本', async () => {
    await insertDevice('u-dq-only', 'DQ-001')
    await insertNight({ userId: 'u-dq-only', deviceSn: 'DQ-001', nightDate: '2026-12-17', quality: 'D' })
    await insertNight({ userId: 'u-dq-only', deviceSn: 'DQ-001', nightDate: '2026-12-18', quality: 'C' })
    await insertNight({ userId: 'u-dq-only', deviceSn: 'DQ-001', nightDate: '2026-12-19', quality: 'D' })

    const window = await loadFollowUpWindow(db, { userId: 'u-dq-only' })
    expect(window.status).toBe('dq_limited')
    expect(window.sampledNights).toBe(3)
    expect(window.usableNights).toBe(0)
    expect(window.excludedNights).toBe(3)
    expect(window.nightsNeeded).toBe(14)
    expect(window.range).toEqual({ from: '2026-12-17', to: '2026-12-19' })
  })
})

describe('跨夜边界', () => {
  it('20:00–次日 12:00 归同一治疗夜：23:50 与次日 00:10 不拆成两晚', async () => {
    const beforeMidnight = new Date(2026, 11, 20, 23, 50)
    const afterMidnight = new Date(2026, 11, 21, 0, 10)
    expect(resolveNight(beforeMidnight)).toEqual({ nightDate: '2026-12-20', inWindow: true, isNap: false })
    expect(resolveNight(afterMidnight)).toEqual({ nightDate: '2026-12-20', inWindow: true, isNap: false })

    await insertDevice('u-cross-night', 'CROSS-001')
    await insertNight({
      userId: 'u-cross-night',
      deviceSn: 'CROSS-001',
      nightDate: '2026-12-20',
      quality: 'A',
      hour: 23,
      minute: 50,
    })
    await insertNight({
      userId: 'u-cross-night',
      deviceSn: 'CROSS-001',
      nightDate: '2026-12-20',
      quality: 'A',
      segmentNo: 2,
      hour: 0,
      minute: 10,
    })

    const window = await loadFollowUpWindow(db, { userId: 'u-cross-night' })
    expect(window.sampledNights).toBe(1)
    expect(window.nights).toEqual([{ nightDate: '2026-12-20', quality: 'A', usable: true }])
  })

  it('12:00 起算补觉，不进入治疗夜窗口', async () => {
    const nap = new Date(2026, 11, 21, 12, 0)
    expect(resolveNight(nap)).toEqual({ nightDate: '2026-12-21', inWindow: false, isNap: true })

    await insertDevice('u-nap-only', 'NAP-001')
    await insertNight({
      userId: 'u-nap-only',
      deviceSn: 'NAP-001',
      nightDate: '2026-12-21',
      quality: 'A',
      hour: 14,
      isNap: true,
    })

    const window = await loadFollowUpWindow(db, { userId: 'u-nap-only' })
    expect(window.status).toBe('no_sample')
    expect(window.sampledNights).toBe(0)
  })
})

describe('纯函数汇总', () => {
  it('窗口按日期升序截断，取最晚 14 晚', () => {
    const nights = Array.from({ length: 20 }, (_, i) => ({
      nightDate: `2026-01-${String(i + 1).padStart(2, '0')}`,
      quality: 'A',
    }))
    const window = summarizeFollowUpWindow(nights)
    expect(window.sampledNights).toBe(14)
    expect(window.range).toEqual({ from: '2026-01-07', to: '2026-01-20' })
    expect(window.status).toBe('ok')
    expect(window.nightsNeeded).toBe(0)
  })

  it('未知质量按最差档处理，不静默当作可用', () => {
    const window = summarizeFollowUpWindow([{ nightDate: '2026-01-01', quality: 'unknown' }])
    expect(window.nights[0]).toEqual({ nightDate: '2026-01-01', quality: 'D', usable: false })
    expect(window.status).toBe('dq_limited')
  })
})
