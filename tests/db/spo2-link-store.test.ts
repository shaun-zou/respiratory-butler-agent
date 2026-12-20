/**
 * BE-02 · 血氧联动落库与跨请求去重（M2-1）。
 *
 * 锁定：
 * - 去重键为真实 `deviceSn|治疗夜|spo2_low`；同一治疗夜永久只触达一次
 *   （规则层 24h 后可能再判 linked，落库层一律 duplicate）；
 * - 同一治疗夜重复请求不再触达（duplicate），且不重复落库；
 * - 夜间命中只落库（delivered=false），不阻挡次日摘要置顶；
 * - 多设备家庭按设备隔离，不使用占位 local；
 * - 未达阈值 / 无血氧能力 / 解析失败 / 无样本一律不落库。
 *
 * 不改 RE-02 的 88 / 12 阈值、夜间不穿透与急性症状优先语义。
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createDb, type Db } from '@/lib/db/client'
import { spo2LinkRecords } from '@/lib/db/schema'
import { decideSpo2Link, type Spo2LinkDecision } from '@/lib/rules/spo2-link'
import { UNSUPPORTED, PARSE_ERROR } from '@/lib/telemetry/fields'
import {
  applySpo2LinkRecord,
  loadSpo2LinkHistory,
  recordSpo2Link,
  spo2LinkWindowStart,
} from '@/lib/reports/spo2-link-store'

const NIGHT = '2026-03-11'
const DEVICE = 'SIM-001'
const OTHER_DEVICE = 'SIM-002'
const DAY = new Date(2026, 2, 12, 10, 0)
const NIGHT_TIME = new Date(2026, 2, 12, 2, 0)
const HOUR = 3600000

let db: Db
let close: () => Promise<void>

beforeAll(async () => {
  const created = await createDb({ migrateOnCreate: true })
  db = created.db
  close = () => created.client.close()
})

beforeEach(async () => {
  await db.delete(spo2LinkRecords)
})

afterAll(async () => {
  await close()
})

function linked(over: { at?: Date; deviceSn?: string; nightDate?: string } = {}): Spo2LinkDecision {
  return decideSpo2Link({
    nightDate: over.nightDate ?? NIGHT,
    spo2LowMinutes: 14,
    at: over.at ?? DAY,
    channel: 'morning_digest',
    deviceSn: over.deviceSn ?? DEVICE,
  })
}

function record(decision: Spo2LinkDecision, over: { deviceSn?: string; at?: Date; nightDate?: string } = {}) {
  return recordSpo2Link(db, {
    decision,
    deviceSn: over.deviceSn ?? DEVICE,
    userId: 'u-test',
    nightDate: over.nightDate ?? NIGHT,
    at: over.at ?? DAY,
  })
}

describe('日间联动落库（真实 deviceSn / 24h 窗口）', () => {
  it('落库键为 deviceSn|治疗夜|spo2_low，surface 与分钟数可查', async () => {
    const outcome = await record(linked())
    expect(outcome).toMatchObject({
      action: 'inserted',
      recorded: true,
      delivered: true,
      duplicate: false,
    })
    expect(outcome.key).toBe('SIM-001|2026-03-11|spo2_low')

    const rows = await db.select().from(spo2LinkRecords)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      deviceSn: DEVICE,
      nightDate: NIGHT,
      dedupeKey: 'SIM-001|2026-03-11|spo2_low',
      ruleId: 'AR-09',
      alertLevel: 'LA-3',
      surface: 'morning_digest',
      status: 'linked',
      delivered: true,
      minutes: 14,
    })
  })

  it('同一治疗夜第二次请求：RE-02 拿到 history 即 duplicate，不重复落库', async () => {
    await record(linked())

    const later = new Date(DAY.getTime() + HOUR)
    const history = await loadSpo2LinkHistory(db, { deviceSn: DEVICE, nightDate: NIGHT, at: later })
    expect(history).toHaveLength(1)

    const again = decideSpo2Link({
      nightDate: NIGHT,
      spo2LowMinutes: 14,
      at: later,
      channel: 'morning_digest',
      deviceSn: DEVICE,
      history,
    })
    expect(again.status).toBe('duplicate')
    expect(again.deliver).toBe(false)
    expect(again.minutes).toBe(14)

    const outcome = await recordSpo2Link(db, {
      decision: again,
      deviceSn: DEVICE,
      userId: 'u-test',
      nightDate: NIGHT,
      at: later,
    })
    expect(outcome.duplicate).toBe(true)
    expect(outcome.recorded).toBe(false)
    // 回读保留「已触达」事实，供摘要卡片继续展示
    expect(outcome.delivered).toBe(true)
    expect(await db.select().from(spo2LinkRecords)).toHaveLength(1)
  })

  it('串行重复提交（未先读 history）也只落一条', async () => {
    const first = await record(linked())
    const second = await record(linked())
    expect(first.action).toBe('inserted')
    expect(second.action).toBe('duplicate')
    expect(second.duplicate).toBe(true)
    expect(await db.select().from(spo2LinkRecords)).toHaveLength(1)
  })

  it('并发同键提交（Promise.all）：唯一索引兜底，只 1 行且只有 1 次 recorded', async () => {
    const outcomes = await Promise.all([record(linked()), record(linked())])
    expect(outcomes.filter((o) => o.recorded)).toHaveLength(1)
    expect(outcomes.filter((o) => o.duplicate)).toHaveLength(1)

    const rows = await db.select().from(spo2LinkRecords)
    expect(rows).toHaveLength(1)
    expect(rows[0]?.delivered).toBe(true)
  })
})

describe('24 小时窗口与「同一治疗夜永久只触达一次」', () => {
  it('窗口内（<24h）算重复，恰好 24h 规则层可再判 linked', async () => {
    await record(linked())

    const inside = await loadSpo2LinkHistory(db, {
      deviceSn: DEVICE,
      nightDate: NIGHT,
      at: new Date(DAY.getTime() + 24 * HOUR - 60000),
    })
    expect(inside).toHaveLength(1)

    const boundary = new Date(DAY.getTime() + 24 * HOUR)
    const outside = await loadSpo2LinkHistory(db, { deviceSn: DEVICE, nightDate: NIGHT, at: boundary })
    expect(outside).toHaveLength(0)
    expect(spo2LinkWindowStart(boundary).getTime()).toBe(DAY.getTime())

    const next = decideSpo2Link({
      nightDate: NIGHT,
      spo2LowMinutes: 14,
      at: boundary,
      channel: 'morning_digest',
      deviceSn: DEVICE,
      history: outside,
    })
    expect(next.status).toBe('linked')
  })

  it('>24h：规则仍 linked，落库必须 duplicate、不再触达；卡片可见、行数不变', async () => {
    const first = await record(linked())
    expect(first.recorded).toBe(true)

    const later = new Date(DAY.getTime() + 25 * HOUR)
    const history = await loadSpo2LinkHistory(db, { deviceSn: DEVICE, nightDate: NIGHT, at: later })
    expect(history).toHaveLength(0)
    const rule = decideSpo2Link({
      nightDate: NIGHT,
      spo2LowMinutes: 14,
      at: later,
      channel: 'morning_digest',
      deviceSn: DEVICE,
      history,
    })
    // 规则层只看 24h 历史窗口，超过窗口仍判 linked
    expect(rule.status).toBe('linked')

    const outcome = await recordSpo2Link(db, {
      decision: rule,
      deviceSn: DEVICE,
      userId: 'u-test',
      nightDate: NIGHT,
      at: later,
    })
    // 落库层用唯一键收口：同一治疗夜永久只触达一次
    expect(outcome).toMatchObject({
      action: 'duplicate',
      recorded: false,
      duplicate: true,
      delivered: true,
    })

    // 对外口径：状态回填 duplicate、deliver=false；delivered 事实保留 → 摘要卡片仍可见
    const shown = applySpo2LinkRecord(rule, outcome)
    expect(shown.status).toBe('duplicate')
    expect(shown.deliver).toBe(false)

    expect(await db.select().from(spo2LinkRecords)).toHaveLength(1)
  })

  it('不同治疗夜互不影响', async () => {
    await record(linked())
    const otherNight = await loadSpo2LinkHistory(db, {
      deviceSn: DEVICE,
      nightDate: '2026-03-10',
      at: DAY,
    })
    expect(otherNight).toHaveLength(0)

    const decision = decideSpo2Link({
      nightDate: '2026-03-10',
      spo2LowMinutes: 14,
      at: DAY,
      channel: 'morning_digest',
      deviceSn: DEVICE,
      history: otherNight,
    })
    expect(decision.status).toBe('linked')
  })
})

describe('多设备家庭按设备隔离', () => {
  it('同一夜不同设备各自联动，去重键与落库设备不同', async () => {
    const first = await record(linked())
    expect(first.key).toBe('SIM-001|2026-03-11|spo2_low')

    const otherHistory = await loadSpo2LinkHistory(db, {
      deviceSn: OTHER_DEVICE,
      nightDate: NIGHT,
      at: DAY,
    })
    expect(otherHistory).toHaveLength(0)

    const other = linked({ deviceSn: OTHER_DEVICE })
    expect(other.dedupeKey).toBe('SIM-002|2026-03-11|spo2_low')
    expect(other.status).toBe('linked')

    const outcome = await record(other, { deviceSn: OTHER_DEVICE })
    expect(outcome.action).toBe('inserted')

    const rows = await db.select().from(spo2LinkRecords)
    expect(rows).toHaveLength(2)
    expect(rows.map((r) => r.deviceSn).sort()).toEqual([DEVICE, OTHER_DEVICE])
    // 不再出现占位 local
    expect(rows.every((r) => !r.dedupeKey.startsWith('local|'))).toBe(true)
  })
})

describe('夜间只落库（不触达、不阻挡次日置顶）', () => {
  it('夜间命中写入 delivered=false，history 为空，次日仍可联动', async () => {
    const nightDecision = decideSpo2Link({
      nightDate: NIGHT,
      spo2LowMinutes: 14,
      at: NIGHT_TIME,
      channel: 'morning_digest',
      deviceSn: DEVICE,
    })
    expect(nightDecision.status).toBe('night_record_only')
    expect(nightDecision.deliver).toBe(false)

    const nightOutcome = await recordSpo2Link(db, {
      decision: nightDecision,
      deviceSn: DEVICE,
      userId: 'u-test',
      nightDate: NIGHT,
      at: NIGHT_TIME,
    })
    expect(nightOutcome).toMatchObject({ action: 'inserted', recorded: true, delivered: false })

    const rows = await db.select().from(spo2LinkRecords)
    expect(rows[0]).toMatchObject({ status: 'night_record_only', delivered: false })

    // 只落库不代表已触达：次日摘要的去重历史为空
    const history = await loadSpo2LinkHistory(db, { deviceSn: DEVICE, nightDate: NIGHT, at: DAY })
    expect(history).toHaveLength(0)
    const morning = decideSpo2Link({
      nightDate: NIGHT,
      spo2LowMinutes: 14,
      at: DAY,
      channel: 'morning_digest',
      deviceSn: DEVICE,
      history,
    })
    expect(morning.status).toBe('linked')
  })

  it('夜间重复请求返回 duplicate 且不再落库（对外口径）', async () => {
    const nightDecision = decideSpo2Link({
      nightDate: NIGHT,
      spo2LowMinutes: 14,
      at: NIGHT_TIME,
      channel: 'morning_digest',
      deviceSn: DEVICE,
    })
    await recordSpo2Link(db, {
      decision: nightDecision,
      deviceSn: DEVICE,
      userId: 'u-test',
      nightDate: NIGHT,
      at: NIGHT_TIME,
    })

    const again = await recordSpo2Link(db, {
      decision: nightDecision,
      deviceSn: DEVICE,
      userId: 'u-test',
      nightDate: NIGHT,
      at: new Date(NIGHT_TIME.getTime() + 5 * 60000),
    })
    expect(again.duplicate).toBe(true)
    expect(again.delivered).toBe(false)

    const outward = applySpo2LinkRecord(nightDecision, again)
    expect(outward.status).toBe('duplicate')
    expect(outward.deliver).toBe(false)
    // 分钟数与规则号保持不变（不改判定，只改触达口径）
    expect(outward.minutes).toBe(14)
    expect(outward.ruleId).toBe('AR-09')
    expect(await db.select().from(spo2LinkRecords)).toHaveLength(1)
  })

  it('夜间行次日升级为已触达：同一键仍只 1 行，卡片可用', async () => {
    const nightDecision = decideSpo2Link({
      nightDate: NIGHT,
      spo2LowMinutes: 14,
      at: NIGHT_TIME,
      channel: 'morning_digest',
      deviceSn: DEVICE,
    })
    const nightOutcome = await recordSpo2Link(db, {
      decision: nightDecision,
      deviceSn: DEVICE,
      userId: 'u-test',
      nightDate: NIGHT,
      at: NIGHT_TIME,
    })
    expect(nightOutcome.delivered).toBe(false)

    const morningDecision = decideSpo2Link({
      nightDate: NIGHT,
      spo2LowMinutes: 14,
      at: DAY,
      channel: 'morning_digest',
      deviceSn: DEVICE,
    })
    const promoted = await recordSpo2Link(db, {
      decision: morningDecision,
      deviceSn: DEVICE,
      userId: 'u-test',
      nightDate: NIGHT,
      at: DAY,
    })
    expect(promoted).toMatchObject({ recorded: true, delivered: true, duplicate: false })

    const rows = await db.select().from(spo2LinkRecords)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ status: 'linked', delivered: true, surface: 'morning_digest' })
  })
})

describe('不落库的四态（无有效依据不冒充已联动）', () => {
  it.each([
    ['below_threshold', 11],
    ['unsupported', UNSUPPORTED],
    ['parse_error', PARSE_ERROR],
    ['no_samples', null],
  ] as const)('%s 不写记录', async (_status, minutes) => {
    const decision = decideSpo2Link({
      nightDate: NIGHT,
      spo2LowMinutes: minutes,
      at: DAY,
      channel: 'morning_digest',
      deviceSn: DEVICE,
    })
    const outcome = await record(decision)
    expect(outcome).toMatchObject({ action: 'skipped', recorded: false, duplicate: false })
    expect(await db.select().from(spo2LinkRecords)).toHaveLength(0)
  })

  it('真实 0 分钟按未达阈值处理，不误报', async () => {
    const decision = decideSpo2Link({
      nightDate: NIGHT,
      spo2LowMinutes: 0,
      at: DAY,
      channel: 'morning_digest',
      deviceSn: DEVICE,
    })
    expect(decision.status).toBe('below_threshold')
    expect(await record(decision)).toMatchObject({ action: 'skipped' })
  })
})
