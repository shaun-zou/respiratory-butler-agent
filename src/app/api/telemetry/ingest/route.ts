import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getRuntimeDb } from '@/lib/db/runtime'
import { importTelemetrySegments } from '@/lib/db/telemetry-import'
import { parseTelemetryFile, type ImportFormat } from '@/lib/telemetry/import-parse'
import { assessQuality } from '@/lib/rules/quality'
import { sortSegments } from '@/lib/telemetry/ingest'
import type { TelemetrySegment } from '@/lib/telemetry/fields'

/**
 * 真实形状接入接口（DR-01~08 最小闭环）。
 *
 * 请求：{ format: 'json' | 'csv', content: '<厂商导出原文>', dryRun?: boolean }
 * - 逐行校验失败 → 422，不写库；
 * - dryRun → 只返回逐夜 DQ 预览；
 * - 落库 → 复用 telemetry-import 的整夜幂等/替换策略。
 */

const Body = z.object({
  format: z.enum(['json', 'csv']),
  content: z.string().min(1),
  dryRun: z.boolean().optional(),
})

function groupByNight(segments: TelemetrySegment[]): Map<string, TelemetrySegment[]> {
  const map = new Map<string, TelemetrySegment[]>()
  for (const seg of segments) {
    const list = map.get(seg.nightDate) ?? []
    list.push(seg)
    map.set(seg.nightDate, list)
  }
  return map
}

export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: 'invalid_body', issues: parsed.error.issues }, { status: 400 })
  }

  const { format, content, dryRun } = parsed.data
  let result: ReturnType<typeof parseTelemetryFile>
  try {
    result = parseTelemetryFile(content, format as ImportFormat)
  } catch (err) {
    // 厂商导出整体不可解析（非法 JSON、缺 CSV 表头等）也按校验失败处理，不抛 500
    return NextResponse.json(
      {
        ok: false,
        error: 'validation_failed',
        errors: [{ row: 0, code: 'PARSE_FAILED', message: err instanceof Error ? err.message : '文件无法解析' }],
        unavailableCells: 0,
      },
      { status: 422 },
    )
  }

  if (result.errors.length > 0) {
    return NextResponse.json(
      { ok: false, error: 'validation_failed', errors: result.errors, unavailableCells: result.unavailableCells },
      { status: 422 },
    )
  }
  if (result.segments.length === 0) {
    return NextResponse.json({ ok: false, error: 'no_segments' }, { status: 422 })
  }

  if (dryRun) {
    const nights = [...groupByNight(result.segments).entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([nightDate, segs]) => {
        const nightSegs = segs.filter((s) => !s.isNap)
        const { quality, reasons } = assessQuality(sortSegments(nightSegs.length > 0 ? nightSegs : segs))
        return { nightDate, segments: segs.length, quality, reasons: reasons.map((r) => r.code) }
      })
    return NextResponse.json({
      ok: true,
      dryRun: true,
      unavailableCells: result.unavailableCells,
      nights,
      segments: result.segments.length,
    })
  }

  const { db } = await getRuntimeDb()
  const summary = await importTelemetrySegments(db, result.segments)
  return NextResponse.json({
    ok: true,
    dryRun: false,
    unavailableCells: result.unavailableCells,
    summary,
  })
}
