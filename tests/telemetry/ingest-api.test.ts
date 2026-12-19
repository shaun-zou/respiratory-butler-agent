/**
 * 接入接口与数据状态页（DR-01~08 最小闭环）静态/接口测试。
 */

import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { POST as ingest } from '@/app/api/telemetry/ingest/route'
import { GET as readiness } from '@/app/api/telemetry/readiness/route'

const ROW = {
  device_sn: 'SIM-API-001',
  model: 'SIM-100',
  firmware: '1.4.2',
  night_date: '2026-07-01',
  segment_no: 1,
  start_ts: '2026-07-01T22:30:00.000Z',
  end_ts: '2026-07-02T01:00:00.000Z',
  usage_minutes: 148,
  event_index: 4.1,
  leak_median: 11.2,
  leak_p95: 16.8,
  pressure_avg: 10.1,
  pressure_p95: 12.2,
  mode: 'APAP',
  alarm_codes: [],
  spo2_avg: 95.2,
  spo2_min: 90.1,
  hr_avg: 62,
  position: { supine: 0.6, lateral: 0.4 },
  data_completeness: 1,
  clock_drift_seconds: -12,
  source_channel: 'cloud',
  ingested_at: '2026-07-02T01:30:00.000Z',
  is_nap: false,
}

function req(body: unknown): Request {
  return new Request('http://localhost/api/telemetry/ingest', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

describe('POST /api/telemetry/ingest', () => {
  it('dryRun 校验真实形状 JSON 并返回逐夜 DQ', async () => {
    const res = await ingest(req({ format: 'json', content: JSON.stringify({ segments: [ROW] }), dryRun: true }))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.ok).toBe(true)
    expect(body.dryRun).toBe(true)
    expect(body.nights[0]).toMatchObject({ nightDate: '2026-07-01', quality: 'A' })
  })

  it('CSV 空单元格按 unsupported 收敛，不写 0', async () => {
    const csv = [
      'device_sn,model,firmware,night_date,segment_no,start_ts,end_ts,usage_minutes,event_index,leak_median,leak_p95,pressure_avg,pressure_p95,mode,alarm_codes,spo2_avg,spo2_min,hr_avg,position,data_completeness,clock_drift_seconds,source_channel,ingested_at,is_nap',
      'SIM-API-002,SIM-100,1.4.2,2026-07-02,1,2026-07-02T22:30:00.000Z,2026-07-03T01:00:00.000Z,148,4.1,11.2,,10.1,12.2,APAP,,95.2,90.1,62,,1,-12,cloud,2026-07-03T01:30:00.000Z,false',
    ].join('\n')
    const res = await ingest(req({ format: 'csv', content: csv, dryRun: true }))
    expect(res.status).toBe(200)
    expect((await res.json()).unavailableCells).toBeGreaterThan(0)
  })

  it('校验失败返回 422，不进入落库', async () => {
    const res = await ingest(req({ format: 'json', content: JSON.stringify({ segments: [{ ...ROW, usage_minutes: '一百' }] }) }))
    expect(res.status).toBe(422)
    const body = await res.json()
    expect(body.ok).toBe(false)
    expect(body.errors[0].code).toBe('INVALID_NUMBER')
  })

  it('整份文件不可解析（非法 JSON）返回 422 而非 500', async () => {
    const res = await ingest(req({ format: 'json', content: 'not-json', dryRun: true }))
    expect(res.status).toBe(422)
    const body = await res.json()
    expect(body.error).toBe('validation_failed')
    expect(body.errors[0].code).toBe('PARSE_FAILED')
  })

  it('缺少 format/content 返回 400', async () => {
    expect((await ingest(req({ format: 'json' }))).status).toBe(400)
  })
})

describe('GET /api/telemetry/readiness', () => {
  it('返回 99% 可得率、99% DQ-A、六类夹具与模拟矩阵', async () => {
    const body = await (await readiness()).json()
    expect(body.acceptance.availabilityRate).toBeCloseTo(0.99)
    expect(body.acceptance.dqAShare).toBeCloseTo(0.99)
    expect(body.acceptance.meets).toBe(true)
    expect(body.fixtures).toHaveLength(6)
    expect(body.matrix).toHaveLength(3)
    expect(body.source).toBe('simulated')
    expect(body.confirmed).toBe(false)
    expect(body.assumptions.length).toBeGreaterThanOrEqual(4)
  })
})

describe('数据状态页', () => {
  it('展示门槛、六类夹具、能力矩阵与假设，且不承诺真实机型', () => {
    const page = readFileSync('src/app/data-status/page.tsx', 'utf8')
    expect(page).toContain('/api/telemetry/readiness')
    expect(page).toContain('昨夜数据可得率')
    expect(page).toContain('六类异常夹具')
    expect(page).toContain('模拟机型能力矩阵')
    expect(page).toContain('待产品确认的假设')
    expect(page).toContain('unsupported')
    expect(page).toContain('不推测')
  })
})
