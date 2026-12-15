import { describe, expect, it } from 'vitest'
import { simulateNap, simulateNight, type NightKind } from '@/lib/telemetry/simulator'
import { resolveNight } from '@/lib/rules/night'
import { PARSE_ERROR, UNSUPPORTED } from '@/lib/telemetry/fields'

const KINDS: NightKind[] = [
  'normal',
  'leak',
  'disconnect',
  'backfill',
  'dirty',
  'short',
  'unsupported',
]

function gen(kind: NightKind, nightDate = '2026-03-10') {
  return simulateNight({ kind, nightDate, deviceSn: 'SIM-001', seed: 42 })
}

describe('simulateNight · 六种配方', () => {
  it.each(KINDS)('配方 %s 可生成', (kind) => {
    const segs = gen(kind)
    expect(segs.length).toBeGreaterThan(0)
    for (const s of segs) {
      expect(s.deviceSn).toBe('SIM-001')
      expect(s.nightDate).toBe('2026-03-10')
      expect(s.startTs.getTime()).toBeLessThan(s.endTs.getTime())
    }
  })

  it('同一种子可复现', () => {
    expect(gen('normal')).toEqual(gen('normal'))
  })

  it('不同种子结果不同', () => {
    const a = simulateNight({ kind: 'normal', nightDate: '2026-03-10', deviceSn: 'SIM-001', seed: 1 })
    const b = simulateNight({ kind: 'normal', nightDate: '2026-03-10', deviceSn: 'SIM-001', seed: 2 })
    expect(a[0]!.eventIndex).not.toBe(b[0]!.eventIndex)
  })

  it('所有段落在治疗夜窗口内', () => {
    for (const kind of KINDS) {
      for (const s of gen(kind)) {
        const r = resolveNight(s.startTs)
        expect(r.inWindow).toBe(true)
        expect(r.isNap).toBe(false)
        expect(r.nightDate).toBe('2026-03-10')
      }
    }
  })

  it('正常夜 3 段', () => {
    expect(gen('normal')).toHaveLength(3)
  })

  it('漏气夜后两段漏气显著升高', () => {
    const normal = gen('normal')
    const leak = gen('leak')
    expect(leak[1]!.leakP95 as number).toBeGreaterThan(normal[1]!.leakP95 as number)
    expect(leak[2]!.leakP95 as number).toBeGreaterThan(normal[2]!.leakP95 as number)
  })

  it('断连夜缺第 2 段，空档 > 2 小时', () => {
    const segs = gen('disconnect')
    expect(segs.map((s) => s.segmentNo)).toEqual([1, 3])
    const gapMs = segs[1]!.startTs.getTime() - segs[0]!.endTs.getTime()
    expect(gapMs).toBeGreaterThan(2 * 3600 * 1000)
  })

  it('补传夜上报时间晚 3 天', () => {
    const segs = gen('backfill')
    for (const s of segs) {
      const lag = s.ingestedAt.getTime() - s.endTs.getTime()
      expect(lag).toBeGreaterThan(2 * 24 * 3600 * 1000)
    }
  })

  it('脏夜含漂移、解析失败与不自洽', () => {
    const segs = gen('dirty')
    expect(segs[0]!.clockDriftSeconds).toBeGreaterThan(120)
    expect(segs[1]!.leakP95).toBe(PARSE_ERROR)
    expect(segs[2]!.pressureP95 as number).toBeLessThan(segs[2]!.pressureAvg as number)
  })

  it('样本不足夜总时长 < 120 分钟', () => {
    const segs = gen('short')
    const total = segs.reduce((a, s) => a + (s.usageMinutes as number), 0)
    expect(total).toBeLessThan(120)
  })

  it('机型不支持夜以 unsupported 表示，不是 0', () => {
    const segs = gen('unsupported')
    for (const s of segs) {
      expect(s.leakP95).toBe(UNSUPPORTED)
      expect(s.spo2Avg).toBe(UNSUPPORTED)
      expect(s.position).toBe(UNSUPPORTED)
      expect(s.eventIndex).not.toBe(UNSUPPORTED)
    }
  })
})

describe('simulateNap · 白天补觉', () => {
  it('补觉段标记 isNap 且落在补觉窗口', () => {
    const nap = simulateNap('2026-03-10', 'SIM-001', 99)
    expect(nap.isNap).toBe(true)
    const r = resolveNight(nap.startTs)
    expect(r.isNap).toBe(true)
    expect(r.inWindow).toBe(false)
  })

  it('补觉归到其自然日', () => {
    const nap = simulateNap('2026-03-10', 'SIM-001', 99)
    expect(nap.nightDate).toBe('2026-03-11')
  })
})
