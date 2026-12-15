/**
 * 遥测导入 CLI（阶段 3：真实格式导入）。
 *
 * 用法：
 *   npm run import:telemetry -- samples/telemetry/30-nights.json
 *   npm run import:telemetry -- samples/telemetry/30-nights.csv
 *   npm run import:telemetry -- <file> --dry-run       # 只校验与预览，不写库
 *   npm run import:telemetry -- <file> --skip-errors   # 跳过错误行，导入其余（仍以非 0 退出）
 *
 * 目标库由 DATABASE_URL 决定（缺省 PGlite）；迁移在导入前自动执行。
 * 幂等：同一设备同一治疗夜重复导入 → 内容一致则跳过，内容变化则整夜替换（详见 lib/db/telemetry-import.ts）。
 */

import { readFileSync } from 'node:fs'
import { extname } from 'node:path'
import { createDb } from '@/lib/db/client'
import { importTelemetrySegments } from '@/lib/db/telemetry-import'
import { assessQuality } from '@/lib/rules/quality'
import { sortSegments } from '@/lib/telemetry/ingest'
import { parseTelemetryFile, type ImportFormat } from '@/lib/telemetry/import-parse'
import type { TelemetrySegment } from '@/lib/telemetry/fields'

const MAX_PRINTED_ERRORS = 20

function detectFormat(file: string, override: string | undefined): ImportFormat {
  if (override === 'json' || override === 'csv') return override
  const ext = extname(file).toLowerCase()
  if (ext === '.json') return 'json'
  if (ext === '.csv') return 'csv'
  throw new Error(`无法从扩展名判断格式（${ext || '无'}），请用 --format json|csv 指定`)
}

function argValue(name: string): string | undefined {
  const i = process.argv.indexOf(name)
  if (i === -1) return undefined
  const v = process.argv[i + 1]
  return v && !v.startsWith('--') ? v : undefined
}

function groupByNight(segments: TelemetrySegment[]): Map<string, TelemetrySegment[]> {
  const map = new Map<string, TelemetrySegment[]>()
  for (const seg of segments) {
    const list = map.get(seg.nightDate) ?? []
    list.push(seg)
    map.set(seg.nightDate, list)
  }
  return map
}

async function main(): Promise<number> {
  const positionals = process.argv.slice(2).filter((a) => !a.startsWith('--'))
  const file = positionals[0]
  if (!file) {
    console.error('用法：npm run import:telemetry -- <file.json|file.csv> [--format json|csv] [--dry-run] [--skip-errors]')
    return 1
  }

  const dryRun = process.argv.includes('--dry-run')
  const skipErrors = process.argv.includes('--skip-errors')

  let content: string
  try {
    content = readFileSync(file, 'utf8')
  } catch (e) {
    console.error(`[import] 读取失败：${e instanceof Error ? e.message : String(e)}`)
    return 1
  }

  const format = detectFormat(file, argValue('--format'))
  const parsed = parseTelemetryFile(content, format)

  console.log(`[import] 文件：${file}（${format.toUpperCase()}）`)
  if (parsed.notice) console.log(`[import] 文件标注：${parsed.notice}`)
  console.log(
    `[import] 解析：${parsed.segments.length} 段；空单元格按 unsupported 收敛 ${parsed.unavailableCells} 处`,
  )

  if (parsed.errors.length > 0) {
    console.error(`[import] 校验错误 ${parsed.errors.length} 行：`)
    for (const err of parsed.errors.slice(0, MAX_PRINTED_ERRORS)) {
      console.error(`  行 ${err.row} [${err.code}] ${err.message}`)
    }
    if (parsed.errors.length > MAX_PRINTED_ERRORS) {
      console.error(`  ……其余 ${parsed.errors.length - MAX_PRINTED_ERRORS} 行省略`)
    }
    if (!skipErrors) {
      console.error('[import] 存在错误行，未写库。清洗后重试，或加 --skip-errors 只导入无错夜')
      return 1
    }
    console.error('[import] --skip-errors：仅导入通过校验的段，退出码仍为 1')
  }

  if (parsed.segments.length === 0) {
    console.error('[import] 没有可导入的段')
    return 1
  }

  const nights = [...groupByNight(parsed.segments).entries()].sort(([a], [b]) => a.localeCompare(b))

  if (dryRun) {
    console.log('\n── 干跑（不写库）──')
    const qualityCounts: Record<string, number> = {}
    for (const [nightDate, segs] of nights) {
      // 与落库口径一致：补觉段单独定级，不并入治疗夜质量
      const nightSegs = segs.filter((s) => !s.isNap)
      const { quality } = assessQuality(sortSegments(nightSegs.length > 0 ? nightSegs : segs))
      qualityCounts[quality] = (qualityCounts[quality] ?? 0) + 1
      console.log(`${nightDate}  ${segs.length} 段${segs.length !== nightSegs.length ? `（补觉 ${segs.length - nightSegs.length} 段）` : ''}  DQ ${quality}`)
    }
    console.log(`\n合计 ${nights.length} 夜 / ${parsed.segments.length} 段；DQ 分布 ${JSON.stringify(qualityCounts)}`)
    return parsed.errors.length > 0 ? 1 : 0
  }

  const { db, client } = await createDb({
    migrateOnCreate: true,
    dataDir: process.env.PGLITE_DIR ?? './.pglite',
  })
  try {
    const summary = await importTelemetrySegments(db, parsed.segments)
    console.log(`[import] 目标库：${client.driver}；设备 ${summary.deviceSn}（用户 ${summary.userId}）`)

    console.log('\n── 逐夜结论 ──')
    for (const n of summary.nights) {
      const label = n.action === 'inserted' ? '新增' : n.action === 'replaced' ? '替换' : '跳过'
      console.log(`${label}  ${n.nightDate}  ${n.segments} 段  DQ ${n.quality}${n.reasons.length > 0 ? `（${n.reasons.join('；')}）` : ''}`)
    }

    const count = (action: string) => summary.nights.filter((n) => n.action === action).length
    console.log('\n── 汇总 ──')
    console.log(
      `新增 ${count('inserted')} 夜 / 替换 ${count('replaced')} 夜 / 跳过 ${count('skipped')} 夜；写入 ${summary.segmentsWritten} 段，未变 ${summary.segmentsUnchanged} 段`,
    )
    console.log(`DQ 分布：${JSON.stringify(summary.qualityCounts)}（判定沿用 rules/quality）`)
    if (parsed.notice) console.log(`提示：${parsed.notice}`)
    return parsed.errors.length > 0 ? 1 : 0
  } finally {
    await client.close()
  }
}

main()
  .then((code) => {
    process.exitCode = code
  })
  .catch((e: unknown) => {
    console.error(`[import] 失败：${e instanceof Error ? e.message : String(e)}`)
    process.exitCode = 1
  })
