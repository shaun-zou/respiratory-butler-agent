/**
 * 进程内 PGlite 单例。
 * 多个路由共用同一个连接，避免在同一数据目录上并发打开多个实例。
 */

import { createDb } from '@/lib/db/client'

let dbPromise: ReturnType<typeof createDb> | null = null

export function getRuntimeDb() {
  if (!dbPromise) {
    dbPromise = createDb({ dataDir: process.env.PGLITE_DIR ?? './.pglite' })
  }
  return dbPromise
}
