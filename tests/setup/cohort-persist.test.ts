/**
 * AC-33 · cohort 持久化（users.cohort）与跨页兜底。
 *
 * 锁定：
 * - 选「没有」→ users.cohort=PB-3，选「有」不覆盖已按绑定推导的 PB-1/PB-2；
 * - cookie 丢失后，首页与对话页仍按 users.cohort=PB-3 分流；
 * - 写库入口只接受 has / none，不接受任意 cohort。
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { createDb } from '@/lib/db/client'
import { users } from '@/lib/db/schema'
import { SEED_USER_ID } from '@/lib/db/seed'
import { COHORT_ENDPOINT } from '@/lib/setup/cohort-client'
import {
  loadPersistedCohortFrom,
  nextCohortForChoice,
  saveCohortChoice,
} from '@/lib/setup/cohort-store'
import { resolveCohortFallback, resolveHomeEntry } from '@/lib/setup/first-run'

function src(path: string): string {
  return readFileSync(join(process.cwd(), path), 'utf8')
}

describe('users.cohort 写入语义', () => {
  it('选「没有」写 PB-3；选「有」只纠正 PB-3，不覆盖 PB-1/PB-2', () => {
    expect(nextCohortForChoice('none', null)).toBe('PB-3')
    expect(nextCohortForChoice('none', 'PB-1')).toBe('PB-3')
    expect(nextCohortForChoice('has', 'PB-3')).toBe('PB-2')
    expect(nextCohortForChoice('has', null)).toBe('PB-2')
    expect(nextCohortForChoice('has', 'PB-1')).toBe('PB-1')
    expect(nextCohortForChoice('has', 'PB-2')).toBe('PB-2')
  })

  it('真实落库：写 PB-3 后可读回；改选「有」回到 PB-2', async () => {
    const { db, client } = await createDb({ migrateOnCreate: true })
    try {
      await db
        .insert(users)
        .values({ id: SEED_USER_ID, cohort: 'PB-2', timezone: 'Asia/Shanghai', ageGroup: 'adult' })

      expect(await loadPersistedCohortFrom(db)).toBe('PB-2')
      expect(await saveCohortChoice(db, 'none')).toBe('PB-3')
      expect(await loadPersistedCohortFrom(db)).toBe('PB-3')
      expect(await saveCohortChoice(db, 'has')).toBe('PB-2')

      const rows = await db
        .select({ cohort: users.cohort })
        .from(users)
        .where(eq(users.id, SEED_USER_ID))
      expect(rows).toHaveLength(1)
      expect(rows[0]!.cohort).toBe('PB-2')
    } finally {
      await client.close()
    }
  })

  it('未落库（空表）返回 null，不误报分群', async () => {
    const { db, client } = await createDb({ migrateOnCreate: true })
    try {
      expect(await loadPersistedCohortFrom(db)).toBeNull()
    } finally {
      await client.close()
    }
  })
})

describe('刷新与跨页兜底', () => {
  it('cookie 丢失但 users.cohort=PB-3：首页仍是 PB-3，不显示待办、不再弹门', () => {
    expect(
      resolveHomeEntry({
        param: null,
        cookie: null,
        persistedCohort: 'PB-3',
        deviceBound: true,
        deviceAgeDays: 120,
      }),
    ).toMatchObject({ cohort: 'PB-3', gate: null, showTodos: false, source: 'user' })
  })

  it('对话页无参数时按 cookie / users.cohort 兜底 PB-3，显式参数仍优先', () => {
    expect(resolveCohortFallback({ param: null, cookie: 'none', persisted: null })).toBe('PB-3')
    expect(resolveCohortFallback({ param: null, cookie: null, persisted: 'PB-3' })).toBe('PB-3')
    expect(resolveCohortFallback({ param: 'PB-2', cookie: 'none', persisted: 'PB-3' })).toBe('PB-2')
    expect(resolveCohortFallback({ param: null, cookie: 'has', persisted: 'PB-2' })).toBe('PB-2')
    expect(resolveCohortFallback({ param: null, cookie: null, persisted: null })).toBe('PB-2')
  })
})

describe('持久化入口接线', () => {
  it('写库接口只接受 has / none，先补种子再更新分群', () => {
    const route = src('src/app/api/setup/cohort/route.ts')
    expect(COHORT_ENDPOINT).toBe('/api/setup/cohort')
    expect(route).toContain("z.enum(['has', 'none'])")
    expect(route).toContain('ensureSeeded(db)')
    expect(route).toContain('saveCohortChoice(db')
  })

  it('首页两个选择都先写 cookie 再落库', () => {
    const home = src('src/app/page.tsx')
    const hasBlock = home.slice(home.indexOf('async function chooseHasDevice'), home.indexOf('async function chooseNoDevice'))
    const noneBlock = home.slice(home.indexOf('async function chooseNoDevice'), home.indexOf('function submitAsk'))
    expect(hasBlock.indexOf("writeChoiceCookie('has')")).toBeLessThan(
      hasBlock.indexOf("await persistCohortChoice('has')"),
    )
    expect(noneBlock.indexOf("writeChoiceCookie('none')")).toBeLessThan(
      noneBlock.indexOf("await persistCohortChoice('none')"),
    )
  })
})
