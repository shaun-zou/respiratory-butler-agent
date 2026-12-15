import { describe, expect, it } from 'vitest'
import { ingestSegments, sortSegments } from '@/lib/telemetry/ingest'
import { segmentKey } from '@/lib/telemetry/fields'
import { simulateNight } from '@/lib/telemetry/simulator'

const DEVICE = 'SIM-001'
const NIGHT = '2026-03-10'

function night() {
  return simulateNight({ kind: 'normal', nightDate: NIGHT, deviceSn: DEVICE, seed: 7 })
}

describe('ingestSegments · 幂等去重 DR-08', () => {
  it('首次入库全部新增', () => {
    const segs = night()
    const r = ingestSegments([], segs)
    expect(r.inserted).toHaveLength(segs.length)
    expect(r.duplicates).toHaveLength(0)
    expect(r.conflicts).toHaveLength(0)
  })

  it('同一段重复上报 3 次仍只有 1 条记录', () => {
    const segs = night()
    const first = ingestSegments([], segs)
    expect(first.inserted).toHaveLength(3)

    const second = ingestSegments(first.inserted, segs)
    expect(second.inserted).toHaveLength(0)
    expect(second.duplicates).toHaveLength(3)

    const third = ingestSegments([...first.inserted, ...second.inserted], segs)
    expect(third.inserted).toHaveLength(0)
    expect(third.duplicates).toHaveLength(3)

    const total = new Set([...first.inserted, ...second.inserted, ...third.inserted].map(segmentKey))
    expect(total.size).toBe(3)
  })

  it('幂等键相同但内容不同判为冲突，不覆盖', () => {
    const segs = night()
    const stored = ingestSegments([], segs).inserted
    const tampered = { ...segs[0]!, usageMinutes: 999 }

    const r = ingestSegments(stored, [tampered])
    expect(r.inserted).toHaveLength(0)
    expect(r.duplicates).toHaveLength(0)
    expect(r.conflicts).toHaveLength(1)
    expect(r.conflicts[0]!.existing.usageMinutes).not.toBe(999)
  })

  it('不同段序号互不冲突', () => {
    const segs = night()
    const extra = { ...segs[0]!, segmentNo: 99 }
    const r = ingestSegments(segs, [extra])
    expect(r.inserted).toHaveLength(1)
    expect(r.inserted[0]!.segmentNo).toBe(99)
  })

  it('不同设备同一夜同一段序号互不冲突', () => {
    const a = night()
    const b = simulateNight({ kind: 'normal', nightDate: NIGHT, deviceSn: 'OTHER', seed: 7 })
    const r = ingestSegments(a, b)
    expect(r.inserted).toHaveLength(3)
  })

  it('不同治疗夜同一段序号互不冲突', () => {
    const a = night()
    const b = simulateNight({ kind: 'normal', nightDate: '2026-03-11', deviceSn: DEVICE, seed: 7 })
    const r = ingestSegments(a, b)
    expect(r.inserted).toHaveLength(3)
  })
})

describe('segmentKey', () => {
  it('由设备序列号 + 治疗夜 + 段序号 + 是否补觉构成', () => {
    expect(segmentKey({ deviceSn: 'A', nightDate: '2026-03-10', segmentNo: 2 })).toBe('A|2026-03-10|2|night')
    expect(segmentKey({ deviceSn: 'A', nightDate: '2026-03-10', segmentNo: 2, isNap: true })).toBe(
      'A|2026-03-10|2|nap',
    )
  })

  it('补觉段与治疗夜同段序号不撞键', () => {
    const a = segmentKey({ deviceSn: 'A', nightDate: '2026-03-10', segmentNo: 1 })
    const b = segmentKey({ deviceSn: 'A', nightDate: '2026-03-10', segmentNo: 1, isNap: true })
    expect(a).not.toBe(b)
  })
})

describe('sortSegments', () => {
  it('按段序号升序', () => {
    const segs = night().reverse()
    const sorted = sortSegments(segs)
    expect(sorted.map((s) => s.segmentNo)).toEqual([1, 2, 3])
  })

  it('不修改入参数组', () => {
    const segs = night().reverse()
    const before = segs.map((s) => s.segmentNo)
    sortSegments(segs)
    expect(segs.map((s) => s.segmentNo)).toEqual(before)
  })
})
