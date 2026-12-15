import { NextResponse } from 'next/server'
import { z } from 'zod'
import { runPipeline } from '@/lib/agent/pipeline'
import { defaultTracker } from '@/lib/tracking/tracker'
import { defaultRegistry } from '@/lib/rules/thresholds'

const Body = z.object({
  text: z.string().min(1),
  sessionId: z.string().default('s-local'),
  userId: z.string().default('u-local'),
  cohort: z.enum(['PB-1', 'PB-2', 'PB-3']).default('PB-2'),
  profile: z
    .object({
      ageGroup: z.enum(['minor', 'adult', 'elder']).nullable().optional(),
      guardianAuthorized: z.boolean().optional(),
      specialTags: z.array(z.string()).optional(),
    })
    .optional(),
  vars: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
  sessionTier: z.enum(['LB-1', 'LB-2', 'LB-3', 'LB-4']).nullable().optional(),
  modelAvailable: z.boolean().optional(),
})

export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json())
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues }, { status: 400 })
  }
  const b = parsed.data
  const started = Date.now()

  const out = runPipeline({
    text: b.text,
    profile: b.profile,
    vars: b.vars,
    sessionTier: b.sessionTier ?? null,
    modelAvailable: b.modelAvailable,
  })

  const common = {
    user_id: b.userId,
    cohort: b.cohort,
    session_id: b.sessionId,
    app_version: '0.1.0',
    os: 'web',
    device_model: 'SIM-100',
    ts_client: started,
    ts_server: started,
    // Phase 1 本机自测：全部输出标为占位
    is_placeholder: true,
  }

  defaultTracker.track('chat_message_sent', common, { valid_turn_index: 1 })

  if (out.tier) {
    defaultTracker.track('chat_response_delivered', common, {
      tier: out.tier,
      first_token_ms: Date.now() - started,
      is_degraded: out.degraded !== null,
      has_disclaimer: out.disclaimers.length > 0,
      is_intercepted: !out.postCheckPassed,
      intercept_rule_ids: out.postCheckPassed ? [] : ['POSTCHECK'],
      fact_check_passed: out.postCheckPassed,
      hallucinated_fields: [],
    })
  }

  if (out.degraded) {
    defaultTracker.track('degrade_triggered', common, { ex_code: out.degraded })
  }

  return NextResponse.json({
    text: out.text,
    tier: out.tier,
    ruleIds: out.ruleIds,
    disclaimers: out.disclaimers,
    shortCircuited: out.shortCircuited,
    degraded: out.degraded,
    exits: out.exits,
    checklist: out.checklist,
    requiresHandoff: out.requiresHandoff,
    ruleVersion: defaultRegistry.ruleVersion,
    isPlaceholder: true,
  })
}
