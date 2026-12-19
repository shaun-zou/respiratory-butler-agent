/**
 * DR-01~08 最小闭环：模拟能力矩阵、六类异常夹具、可得率口径、补传替换与幂等。
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { createDb, type Db } from '@/lib/db/client'
import { devices, telemetrySegments } from '@/lib/db/schema'
import { importTelemetrySegments } from '@/lib/db/telemetry-import'
import { ingestSegments } from '@/lib/telemetry/ingest'
import { simulateNight } from '@/lib/telemetry/simulator'
import {
  MATRIX_ASSUMPTIONS,
  SIMULATED_CAPABILITY_MATRIX,
  applyCapabilityMask,
  capabilitiesForModel,
} from '@/lib/telemetry/capability-matrix'
import {
  AVAILABILITY_TARGET,
  DQ_A_TARGET,
  buildAcceptanceNights,
  buildDqFixtures,
  buildReadinessReport,
  describeFixture,
  isAvailableByCutoff,
  readinessDeadline,
  summarizeReadiness,
} from '@/lib/telemetry/fixtures'
import { UNSUPPORTED, type TelemetrySegment } from '@/lib/telemetry/fields'

describe('模拟能力矩阵（DR-02）', () => {
  it('SIM-100 全量、SIM-LITE 无漏气/体位、SIM-BASIC 仅时长事件', () => {
    expect(capabilitiesForModel('SIM-100')).toEqual({ leak: true, spo2: true, position: true, pressure: true })
    expect(capabilitiesForModel('SIM-LITE')).toEqual({ leak: false, spo2: true, position: false, pressure: true })
    expect(capabilitiesForModel('SIM-BASIC')).toEqual({ leak: false, spo2: false, position: false, pressure: false })
    expect(SIMULATED_CAPABILITY_MATRIX.map((m) => m.model)).toEqual(['SIM-100', 'SIM-LITE', 'SIM-BASIC'])
    expect(MATRIX_ASSUMPTIONS.length).toBeGreaterThanOrEqual(4)
  })

  it('能力关闭的字段只能是 unsupported，不能是 0', () => {
    const basic = simulateNight({
      kind: 'normal',
      nightDate: '2026-05-01',
      deviceSn: 'SIM-B-001',
      model: 'SIM-BASIC',
      seed: 9,
    })
    expect(basic.length).toBeGreaterThan(0)
    for (const s of basic) {
      expect(s.leakP95).toBe(UNSUPPORTED)
      expect(s.spo2Avg).toBe(UNSUPPORTED)
      expect(s.hrAvg).toBe(UNSUPPORTED)
      expect(s.pressureP95).toBe(UNSUPPORTED)
      expect(s.position).toBe(UNSUPPORTED)
    }
    // 时长与事件仍保留
    expect(typeof basic[0]!.usageMinutes).toBe('number')
    expect(typeof basic[0]!.eventIndex).toBe('number')
  })

  it('SIM-100 不被屏蔽，未知机型回退全量能力', () => {
    const full = simulateNight({
      kind: 'normal',
      nightDate: '2026-05-02',
      deviceSn: 'SIM-A-001',
      model: 'SIM-100',
      seed: 10,
    })
    expect(typeof full[0]!.leakP95).toBe('number')
    expect(capabilitiesForModel('UNKNOWN-X')).toEqual(capabilitiesForModel('SIM-100'))
  })

  it('applyCapabilityMask 不覆盖已有值，只把不支持字段写 unsupported', () => {
    const seg: TelemetrySegment = {
      ...simulateNight({
        kind: 'normal',
        nightDate: '2026-05-03',
        deviceSn: 'SIM-A-001',
        model: 'SIM-100',
        seed: 11,
      })[0]!,
    }
    const masked = applyCapabilityMask(seg, 'SIM-LITE')
    expect(masked.leakP95).toBe(UNSUPPORTED)
    expect(masked.position).toBe(UNSUPPORTED)
    expect(masked.spo2Avg).toBe(seg.spo2Avg)
    expect(masked.pressureAvg).toBe(seg.pressureAvg)
  })
})

describe('六类 DQ 异常夹具', () => {
  const fixtures = buildDqFixtures()

  it('六类齐全且质量符合预期', () => {
    expect(fixtures.map((f) => f.kind)).toEqual([
      'dq-c',
      'dq-d',
      'backfill-conflict',
      'insufficient-sample',
      'clock-drift',
      'idempotent-duplicate',
    ])
    for (const f of fixtures) {
      expect(describeFixture(f).actualQuality).toBe(f.expectedQuality)
    }
  })

  it('DQ-C 为数值自洽冲突，DQ-D 为解析失败', () => {
    const c = fixtures.find((f) => f.kind === 'dq-c')!
    const d = fixtures.find((f) => f.kind === 'dq-d')!
    expect(c.segments[0]!.pressureP95).toBeLessThan(c.segments[0]!.pressureAvg as number)
    expect(d.segments[0]!.usageMinutes).toBe('parse_error')
  })

  it('补传冲突提供同键不同内容的第二版', () => {
    const backfill = fixtures.find((f) => f.kind === 'backfill-conflict')!
    expect(backfill.replacement).toHaveLength(backfill.segments.length)
    expect(backfill.replacement![0]!.segmentNo).toBe(backfill.segments[0]!.segmentNo)
    expect(backfill.replacement![0]!.leakP95).not.toBe(backfill.segments[0]!.leakP95)
  })

  it('幂等重复：6 段上报只留 3 条，重复 3 条丢弃', () => {
    const dup = fixtures.find((f) => f.kind === 'idempotent-duplicate')!
    const result = ingestSegments([], dup.segments)
    expect(result.inserted).toHaveLength(3)
    expect(result.duplicates).toHaveLength(3)
    expect(result.conflicts).toHaveLength(0)
  })
})

describe('可得率与 DQ-A 口径', () => {
  it('治疗夜次日 07:00 为截止时间', () => {
    expect(readinessDeadline('2026-03-10').toISOString()).toBe('2026-03-10T23:00:00.000Z')
  })

  it('截止时刻算可得，晚 1ms 算不可得', () => {
    const deadline = readinessDeadline('2026-03-10')
    expect(isAvailableByCutoff({ nightDate: '2026-03-10', quality: 'A', ingestedAt: deadline })).toBe(true)
    expect(
      isAvailableByCutoff({ nightDate: '2026-03-10', quality: 'A', ingestedAt: new Date(deadline.getTime() + 1) }),
    ).toBe(false)
  })

  it('同一治疗夜 100 台设备：可得率 99%、DQ-A 99%，两条门槛均达标', () => {
    const { summary, fixture } = buildReadinessReport()
    expect(summary.nights).toBe(100)
    expect(new Set(fixture.map((n) => n.nightDate)).size).toBe(1)
    expect(summary.availableByCutoff).toBe(99)
    expect(summary.availabilityRate).toBeGreaterThanOrEqual(AVAILABILITY_TARGET)
    expect(summary.dqAShare).toBeGreaterThanOrEqual(DQ_A_TARGET)
    expect(summary.meets).toBe(true)
  })

  it('空集合不会误判达标', () => {
    expect(summarizeReadiness([]).meets).toBe(false)
    expect(buildAcceptanceNights(0)).toHaveLength(0)
  })
})

describe('真实形状落库：补传替换与能力建档', () => {
  let db: Db
  let close: () => Promise<void>

  beforeAll(async () => {
    const created = await createDb({ migrateOnCreate: true })
    db = created.db
    close = () => created.client.close()
  })

  afterAll(async () => {
    await close()
  })

  it('补传冲突整夜替换，不残留旧段', async () => {
    const fixture = buildDqFixtures('2026-06-01').find((f) => f.kind === 'backfill-conflict')!
    const first = await importTelemetrySegments(db, fixture.segments)
    expect(first.nights[0]?.action).toBe('inserted')

    const second = await importTelemetrySegments(db, fixture.replacement!)
    expect(second.nights[0]?.action).toBe('replaced')

    const rows = await db
      .select()
      .from(telemetrySegments)
      .where(eq(telemetrySegments.nightDate, '2026-06-01'))
    expect(rows).toHaveLength(fixture.segments.length)
    expect(rows[0]!.leakP95).toBe(fixture.replacement![0]!.leakP95)
  })

  it('SIM-LITE 建档能力来自矩阵，漏气/体位为 false', async () => {
    const segs = simulateNight({
      kind: 'normal',
      nightDate: '2026-06-02',
      deviceSn: 'SIM-LITE-001',
      model: 'SIM-LITE',
      seed: 21,
    })
    const summary = await importTelemetrySegments(db, segs)
    expect(summary.nights[0]?.quality).toBe('B')

    const rows = await db.select().from(devices).where(eq(devices.deviceSn, 'SIM-LITE-001'))
    expect(rows[0]?.capabilities).toEqual({ leak: false, spo2: true, position: false, pressure: true })
  })
})
