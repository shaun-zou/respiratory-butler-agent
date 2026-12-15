/**
 * PG-26 会话管理（FR-CHAT-09 / DP-03）。
 *
 * GET 列出历史会话；DELETE 删除单个会话或全部会话消息。
 * 删除立即生效、不可恢复；同时清空进程内上下文，下一轮即剔除。
 */

import { NextResponse } from 'next/server'
import { eq } from 'drizzle-orm'
import { createDb } from '@/lib/db/client'
import { getRuntimeDb } from '@/lib/db/runtime'
import { SEED_USER_ID, seedDatabase } from '@/lib/db/seed'
import { messages, sessions } from '@/lib/db/schema'
import { groupSessions } from '@/lib/chat/sessions'
import { resetAllChatSessions, resetChatSession } from '@/lib/agent/session-store'
import { sql } from 'drizzle-orm'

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

export async function GET() {
  const { db } = await getDb()
  const rows = await db.select().from(messages)
  const summaries = groupSessions(
    rows.map((m) => ({
      sessionId: m.sessionId,
      role: m.role,
      content: m.content,
      createdAt: m.createdAt,
      tier: m.tier,
    })),
  )
  return NextResponse.json({ sessions: summaries, empty: summaries.length === 0 })
}

export async function DELETE(req: Request) {
  const { searchParams } = new URL(req.url)
  const sessionId = searchParams.get('sessionId')
  const all = searchParams.get('all') === '1'
  if (!sessionId && !all) {
    return NextResponse.json({ error: '需要 sessionId 或 all=1' }, { status: 400 })
  }

  const { db } = await getDb()
  if (all) {
    await db.delete(messages)
    await db.delete(sessions)
    resetAllChatSessions()
    return NextResponse.json({ ok: true, deleted: 'all' })
  }

  await db.delete(messages).where(eq(messages.sessionId, sessionId!))
  await db.delete(sessions).where(eq(sessions.id, sessionId!))
  resetChatSession(sessionId!)
  return NextResponse.json({ ok: true, deleted: sessionId })
}
