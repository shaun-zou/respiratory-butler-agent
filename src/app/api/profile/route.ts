/**
 * PG-12 方案与画像配置接口（FR-PREP-06/07/08/09；AC-08/AC-11）。
 *
 * GET  返回四块配置、每块上一版与回滚可用性；
 * POST 更新或一键回滚，必须带变更理由；所有变更写入 profile.reminder_rules.config 并保留历史。
 */

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { eq, sql } from 'drizzle-orm'
import { createDb } from '@/lib/db/client'
import { getRuntimeDb } from '@/lib/db/runtime'
import { SEED_USER_ID, seedDatabase } from '@/lib/db/seed'
import { profile } from '@/lib/db/schema'
import {
  DEFAULT_CONFIG,
  applyUpdate,
  buildProfileView,
  parseConfig,
  rollback,
  type ProfileBlockKey,
  type ProfileConfig,
} from '@/lib/profile/config'

const Body = z.object({
  action: z.enum(['update', 'rollback']),
  block: z.enum(['sleep', 'goal', 'reminder', 'style']),
  patch: z.record(z.unknown()).optional(),
  reason: z.string().optional(),
})

let dbPromise: ReturnType<typeof createDb> | null = null

async function getDb() {
  if (!dbPromise) {
    dbPromise = getRuntimeDb()
    const { db } = await dbPromise
    const rows = await db.execute(sql`select count(*)::int as n from telemetry_segments`)
    if ((rows.rows[0] as { n: number }).n === 0) {
      await seedDatabase(db)
    }
  }
  return dbPromise
}

async function loadConfig(): Promise<{ config: ProfileConfig; exists: boolean }> {
  const { db } = await getDb()
  const rows = await db.select().from(profile).where(eq(profile.userId, SEED_USER_ID)).limit(1)
  const row = rows[0]
  if (!row) return { config: DEFAULT_CONFIG, exists: false }
  return { config: parseConfig(row.reminderRules), exists: true }
}

async function saveConfig(config: ProfileConfig): Promise<void> {
  const { db } = await getDb()
  const values = {
    sleepWindow: config.sleep,
    goal: config.goal.type,
    style: config.style,
    reminderRules: { config } as Record<string, unknown>,
  }
  const existing = await db.select({ userId: profile.userId }).from(profile).where(eq(profile.userId, SEED_USER_ID)).limit(1)
  if (existing.length === 0) {
    await db.insert(profile).values({ userId: SEED_USER_ID, ...values })
  } else {
    await db.update(profile).set(values).where(eq(profile.userId, SEED_USER_ID))
  }
}

export async function GET() {
  const { config } = await loadConfig()
  return NextResponse.json({
    config,
    blocks: buildProfileView(config),
    history: [...config.history].reverse().slice(0, 10),
    ruleVersion: 'profile-v1',
  })
}

export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json())
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues }, { status: 400 })
  }
  const { action, block, patch, reason } = parsed.data
  const { config } = await loadConfig()

  const result =
    action === 'rollback'
      ? rollback(config, block as ProfileBlockKey)
      : applyUpdate(config, block as ProfileBlockKey, patch ?? {}, reason ?? '', new Date())

  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 })
  }

  await saveConfig(result.config)
  return NextResponse.json({
    config: result.config,
    blocks: buildProfileView(result.config),
    history: [...result.config.history].reverse().slice(0, 10),
  })
}
