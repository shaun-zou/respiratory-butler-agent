/**
 * PG-20 授权撤回（DP-04 / AC-05）。
 * 逐项设置授权；撤回家人共享后分享链接立即失效（当前 MVP 无分享链接，状态位先落地）。
 */

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { eq } from 'drizzle-orm'
import { createDb } from '@/lib/db/client'
import { getRuntimeDb } from '@/lib/db/runtime'
import { SEED_USER_ID } from '@/lib/db/seed'
import { userConsents } from '@/lib/db/schema'
import { consentView, isConsentKey, shareLinksActive } from '@/lib/privacy/consents'

const Body = z.object({
  key: z.string().min(1),
  granted: z.boolean(),
})

let dbPromise: ReturnType<typeof createDb> | null = null

async function getDb() {
  if (!dbPromise) dbPromise = getRuntimeDb()
  return dbPromise
}

export async function PATCH(req: Request) {
  const parsed = Body.safeParse(await req.json())
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues }, { status: 400 })
  }
  const { key, granted } = parsed.data
  if (!isConsentKey(key)) {
    return NextResponse.json({ error: '未知的授权项' }, { status: 400 })
  }

  const { db } = await getDb()
  const updatedAt = new Date()
  const existing = await db
    .select({ id: userConsents.id })
    .from(userConsents)
    .where(eq(userConsents.userId, SEED_USER_ID))
  const has = existing.length > 0
  if (has) {
    await db
      .insert(userConsents)
      .values({ userId: SEED_USER_ID, consentKey: key, granted, updatedAt })
      .onConflictDoUpdate({
        target: [userConsents.userId, userConsents.consentKey],
        set: { granted, updatedAt },
      })
  } else {
    await db.insert(userConsents).values({ userId: SEED_USER_ID, consentKey: key, granted, updatedAt })
  }

  const rows = await db.select().from(userConsents).where(eq(userConsents.userId, SEED_USER_ID))
  const items = consentView(
    rows.map((r) => ({
      consentKey: r.consentKey,
      granted: r.granted,
      updatedAt: r.updatedAt ? r.updatedAt.toISOString() : null,
    })),
  )
  return NextResponse.json({
    consents: items,
    shareLinks: { active: shareLinksActive(items), count: 0 },
    notice: granted ? '已开启。' : '已撤回，依赖该授权的功能与分享链接立即失效。',
  })
}
