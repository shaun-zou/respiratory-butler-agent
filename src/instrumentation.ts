/**
 * Next.js 启动钩子（Next 15 instrumentation）。
 *
 * 进程启动即初始化数据库：按 DB_AUTO_MIGRATE / DB_AUTO_SEED 执行迁移与可选种子，
 * 使 staging 启动顺序为「等待 Postgres → 迁移 → （可选）种子 → 就绪」，而不是等首个请求。
 *
 * 失败只记录日志、不阻塞进程启动：容器健康检查会通过 /api/health 反映数据库不可用。
 */

export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return
  if (process.env.NEXT_PHASE === 'phase-production-build') return

  const { envFlag, getRuntimeDb } = await import('./lib/db/runtime')
  const autoMigrate = envFlag('DB_AUTO_MIGRATE', true)
  const autoSeed = envFlag('DB_AUTO_SEED', false)
  if (!autoMigrate && !autoSeed) {
    console.log('[db] 启动迁移与种子均关闭（DB_AUTO_MIGRATE=0 / DB_AUTO_SEED=0）')
    return
  }

  const started = Date.now()
  try {
    await getRuntimeDb()
    console.log(`[db] 启动初始化完成，用时 ${Date.now() - started}ms`)
  } catch (e) {
    console.error(`[db] 启动初始化失败：${e instanceof Error ? e.message : String(e)}`)
  }
}
