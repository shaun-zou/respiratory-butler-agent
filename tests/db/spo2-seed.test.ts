/**
 * DATA-02 种子夹具（M2-1）：30 夜种子包含 1 个低氧夜，字段可从库内原始样本回放；
 * 种子写入幂等，不重复插入。
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'
import { createDb, type Db } from '@/lib/db/client'
import {
  SEED_HYPOXIA_INDEX,
  SEED_PLAN,
  ensureSeeded,
  seedDatabase,
} from '@/lib/db/seed'
import { deriveSpo2LowMinutes } from '@/lib/rules/spo2'
import { parseSpo2Samples } from '@/lib/telemetry/fields'

let db: Db
let close: () => Promise<void>
let seededSegments = 0

const HYPOXIA_DATE = SEED_PLAN[SEED_HYPOXIA_INDEX]!.nightDate
const LATEST_DATE = SEED_PLAN.at(-1)!.nightDate

async function samplesOf(nightDate: string) {
  const rows = await db.execute(
    sql`select spo2_samples from telemetry_segments where night_date = ${nightDate} and is_nap = false order by segment_no`,
  )
  return (rows.rows as Array<{ spo2_samples: unknown }>).flatMap(
    (r) => parseSpo2Samples(r.spo2_samples) ?? [],
  )
}

beforeAll(async () => {
  const created = await createDb({ migrateOnCreate: true })
  db = created.db
  close = () => created.client.close()
  const result = await seedDatabase(db)
  seededSegments = result.segments
})

afterAll(async () => {
  await close()
})

describe('种子中的低氧夹具', () => {
  it('第 27 夜为低氧夜，原始样本可推导 14 分钟 <88%', async () => {
    expect(SEED_PLAN[SEED_HYPOXIA_INDEX]!.spo2Profile).toBe('low')
    const samples = await samplesOf(HYPOXIA_DATE)
    expect(samples.length).toBeGreaterThan(0)
    const r = deriveSpo2LowMinutes(samples)
    expect(r.status).toBe('ok')
    expect(r.minutes).toBe(14)
  })

  it('最后一夜保持正常画像，低氧分钟为 0', async () => {
    const samples = await samplesOf(LATEST_DATE)
    const r = deriveSpo2LowMinutes(samples)
    expect(r.status).toBe('ok')
    expect(r.minutes).toBe(0)
  })

  it('脏夜原始样本保留 parse_error，不以 0 冒充', async () => {
    const dirty = SEED_PLAN.find((p) => p.kind === 'dirty')!
    const samples = await samplesOf(dirty.nightDate)
    const r = deriveSpo2LowMinutes(samples)
    expect(r.status).toBe('parse_error')
    expect(r.minutes).toBeNull()
  })

  it('种子写入幂等：重复 ensureSeeded 不再插入', async () => {
    const second = await ensureSeeded(db)
    expect(second.seeded).toBe(false)
    expect(second.segments).toBe(seededSegments)
    const rows = await db.execute(sql`select count(*)::int as n from telemetry_segments`)
    expect(Number((rows.rows[0] as { n: number }).n)).toBe(seededSegments)
  })
})
