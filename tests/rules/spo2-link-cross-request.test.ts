/**
 * BE-02 · 对话链路的跨请求去重与真实 deviceSn（M2-1）。
 *
 * 锁定：
 * - decideSpo2Link 的对话调用点会带入 history：同一设备同一治疗夜已触达后返回 duplicate，
 *   不再出 AR-09 话术（不重复触达）；
 * - 去重键使用真实设备序列号，多设备互不影响；
 * - 接口层（/api/chat、/api/reports/morning）负责读历史与落库，纯函数仍不写库。
 *
 * 不改 88 / 12 阈值、AR-09 夜间不穿透、急性症状优先与 guard/ 判定。
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { emptyChatSession, runChatTurn, type ChatData } from '@/lib/agent/chat-turn'
import { computeNightMetrics, type NightMetrics } from '@/lib/rules/metrics'
import { spo2LinkDedupeKey } from '@/lib/rules/spo2-link'
import { shouldHandleChatSpo2Link } from '@/lib/reports/spo2-link-store'
import { SPO2_FIXTURE_DATE, buildSpo2Fixtures } from '@/lib/telemetry/fixtures'
import type { TelemetrySegment } from '@/lib/telemetry/fields'

const CHAT_ROUTE = readFileSync(join(process.cwd(), 'src/app/api/chat/route.ts'), 'utf8')
const MORNING_ROUTE = readFileSync(
  join(process.cwd(), 'src/app/api/reports/morning/route.ts'),
  'utf8',
)

const NIGHT_DATE = SPO2_FIXTURE_DATE
const DAY = new Date(2026, 2, 12, 10, 0)

function lowSpo2Metrics(): NightMetrics {
  const fixture = buildSpo2Fixtures().find((f) => f.kind === 'low-spo2')
  if (!fixture) throw new Error('缺少夹具：low-spo2')
  const segments: TelemetrySegment[] = fixture.segments
  return computeNightMetrics(NIGHT_DATE, segments)
}

function chatData(over: Partial<ChatData> = {}): ChatData {
  const metrics = lowSpo2Metrics()
  return {
    nightDate: metrics.nightDate,
    metrics,
    nights: [metrics],
    lastUpdate: '07:10',
    deviceModel: 'SIM-100',
    deviceSn: 'SIM-001',
    sampleNights: 1,
    ...over,
  }
}

function ask(over: Partial<Parameters<typeof runChatTurn>[0]> = {}) {
  return runChatTurn({
    text: '昨晚血氧多少',
    data: chatData(),
    at: DAY,
    session: emptyChatSession(),
    ...over,
  })
}

describe('对话链路的 24h 去重', () => {
  it('首次日间提问命中 AR-09，去重键是真实设备序列号', () => {
    const first = ask()
    expect(first.ruleIds).toEqual(['AR-09'])
    expect(first.text).toContain('14 分钟低于 88%')
    expect(first.spo2Link?.status).toBe('linked')
    expect(first.spo2Link?.dedupeKey).toBe('SIM-001|2026-03-12|spo2_low')
    expect(first.spo2Link?.surface).toBe('day_chat')
  })

  it('同一治疗夜已触达后再次提问返回 duplicate，不再出 AR-09 话术', () => {
    const first = ask()
    const key = first.spo2Link!.dedupeKey

    const second = ask({
      at: new Date(DAY.getTime() + 3600000),
      spo2LinkHistory: [{ key, at: DAY }],
    })
    expect(second.spo2Link?.status).toBe('duplicate')
    expect(second.spo2Link?.deliver).toBe(false)
    expect(second.ruleIds).not.toContain('AR-09')
    expect(second.text).not.toContain('分钟低于 88%')
  })

  it('超出 24h 窗口或换一台设备仍可联动（按设备隔离）', () => {
    const key = spo2LinkDedupeKey(NIGHT_DATE, 'SIM-001')

    const after24h = ask({
      at: new Date(DAY.getTime() + 24 * 3600000),
      spo2LinkHistory: [{ key, at: DAY }],
    })
    expect(after24h.spo2Link?.status).toBe('linked')

    const otherDevice = ask({
      data: chatData({ deviceSn: 'SIM-002' }),
      spo2LinkHistory: [{ key, at: DAY }],
    })
    expect(otherDevice.spo2Link?.status).toBe('linked')
    expect(otherDevice.spo2Link?.dedupeKey).toBe('SIM-002|2026-03-12|spo2_low')
  })

  it('夜间提问仍走 AA-3，不触发 AR-09 日间联动', () => {
    const atNight = ask({ at: new Date(2026, 2, 12, 2, 0) })
    expect(atNight.scenario).toBe('AA-3')
    expect(atNight.ruleIds).not.toContain('AR-09')
    expect(atNight.spo2Link?.status).toBe('night_record_only')
  })

  it('夜间命中也要落库（P2-1）；同夜重复只回读；日间未真正出 AR-09 话术时不落库', () => {
    const atNight = ask({ at: new Date(2026, 2, 12, 2, 0) })
    expect(shouldHandleChatSpo2Link(atNight.spo2Link, atNight.ruleIds)).toBe(true)

    const day = ask()
    expect(shouldHandleChatSpo2Link(day.spo2Link, day.ruleIds)).toBe(true)
    expect(shouldHandleChatSpo2Link(day.spo2Link, ['AA-4'])).toBe(false)
    expect(shouldHandleChatSpo2Link(null, [])).toBe(false)

    // duplicate 也要处理（回读已有行，让响应能带 record.duplicate=true），但不落库
    const dup = day.spo2Link ? { ...day.spo2Link, status: 'duplicate' as const } : null
    expect(shouldHandleChatSpo2Link(dup, [])).toBe(true)
  })
})

describe('接口层接线（真实设备序列号 + history + 落库）', () => {
  it('对话路由读取去重历史并落库，且把真实 deviceSn 传给判定', () => {
    expect(CHAT_ROUTE).toContain('loadSpo2LinkHistory')
    expect(CHAT_ROUTE).toContain('recordSpo2Link')
    expect(CHAT_ROUTE).toContain('shouldHandleChatSpo2Link')
    expect(CHAT_ROUTE).toContain('applySpo2LinkRecord')
    expect(CHAT_ROUTE).toContain('spo2LinkHistory')
    expect(CHAT_ROUTE).toContain('deviceSn: segments[0]?.deviceSn')
  })

  it('晨间路由按设备取数、传 history 并落库（键含真实 deviceSn）', () => {
    expect(MORNING_ROUTE).toContain("searchParams.get('device')")
    expect(MORNING_ROUTE).toContain('loadSpo2LinkHistory')
    expect(MORNING_ROUTE).toContain('recordSpo2Link')
    expect(MORNING_ROUTE).toContain('spo2LinkHistory')
    expect(MORNING_ROUTE).toContain('resolveTrackingIdentity')
    // 埋点身份不写死：不硬编码种子用户 / PB-2 / s-morning（P2-5）
    expect(MORNING_ROUTE).not.toContain("cohort: 'PB-2'")
    expect(MORNING_ROUTE).not.toContain("session_id: 's-morning'")
    expect(MORNING_ROUTE).not.toContain('user_id: SEED_USER_ID')
    // 不再用占位 local 组键
    expect(MORNING_ROUTE).not.toContain("'local'")
  })
})
