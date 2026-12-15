import { NextResponse } from 'next/server'
import { z } from 'zod'
import { simulateNight } from '@/lib/telemetry/simulator'
import { assessQuality } from '@/lib/rules/quality'

const Body = z.object({
  kind: z.enum(['normal', 'leak', 'disconnect', 'backfill', 'dirty', 'short', 'unsupported']),
  nightDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  deviceSn: z.string().min(1),
  model: z.string().optional(),
  seed: z.number().int().optional(),
})

export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json())
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues }, { status: 400 })
  }

  const segments = simulateNight(parsed.data)
  const quality = assessQuality(segments)

  return NextResponse.json({
    segments,
    quality: quality.quality,
    reasons: quality.reasons,
  })
}
