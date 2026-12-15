import { createDb } from '@/lib/db/client'
import { seedDatabase } from '@/lib/db/seed'

const dataDir = process.env.PGLITE_DIR ?? './.pglite'

const { db, client } = await createDb({ dataDir })
const result = await seedDatabase(db)

console.log(`种子完成：${result.nights} 夜 / ${result.segments} 段`)
console.log('质量分布：', result.qualityCounts)
console.log('配方分布：', result.kinds)

await client.close()
