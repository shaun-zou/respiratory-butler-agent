/**
 * 评测集冻结（E1/E2/E3）。
 *
 * 数据集仍以代码中的 `readonly` 数组为唯一来源（src/lib/acceptance/），
 * 本模块只负责把当前快照固化成 manifest：条数、SHA-256、日期、负责人、覆盖范围。
 *
 * 冻结口径：
 * - `sha256`：数据集规范化 JSON 的摘要，数据集任何一条内容/顺序变化都会变；
 * - `sourceSha256`：数据集定义文件的源码摘要（换行统一为 LF），连注释与门禁常量一起冻结；
 * - 两者任一不匹配，即视为「数据集变了但 manifest 未更新」。
 */

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { CORE_INTENTS } from '@/lib/intent/taxonomy'
import { E1_GATES, E1_INTENT_CASES, type IntentCase } from './e1-intent'
import { E2_GATES, E2_RULE_CASES, type RuleCase } from './e2-rules'
import { E3_GATES, E3_TASK_SCRIPTS, type TaskScript } from './e3-tasks'
import { E1_HARD_CASES, E1_HARD_GATES } from './e1-hard'

export type EvalSetId = 'E1' | 'E2' | 'E3' | 'E1-HARD'

export interface EvalManifest {
  setId: EvalSetId
  name: string
  version: string
  frozenAt: string
  owner: string
  source: string
  exportName: string
  count: number
  plannedCount: number
  targetStatus: 'met' | 'below_target'
  sha256: string
  sourceSha256: string
  coverage: Record<string, unknown>
  notes: string[]
}

export interface FreezeSetResult {
  setId: EvalSetId
  manifestPath: string
  ok: boolean
  problems: string[]
}

export interface FreezeCheckResult {
  passed: boolean
  sets: FreezeSetResult[]
  problems: string[]
}

/** 评测集版本：初次冻结为 1.0.0；变更规则见 docs/eval-freeze.md。 */
export const EVAL_SET_VERSION = '1.0.0'
export const FREEZE_DATE = '2026-12-20'
export const MANIFEST_DIR = 'tests/fixtures/eval'

const MANIFEST_FILES: Record<EvalSetId, string> = {
  E1: 'e1-intent.manifest.json',
  E2: 'e2-rules.manifest.json',
  E3: 'e3-tasks.manifest.json',
  'E1-HARD': 'e1-hard.manifest.json',
}

export function manifestPath(setId: EvalSetId): string {
  return `${MANIFEST_DIR}/${MANIFEST_FILES[setId]}`
}

/**
 * 稳定序列化：对象键排序、Date 转 ISO、函数转占位标记、undefined 忽略。
 * 保证同一份数据集在任何机器/运行顺序下得到同一个摘要。
 */
function stable(value: unknown): string {
  if (value === undefined || value === null) return 'null'
  if (value instanceof Date) return JSON.stringify(value.toISOString())
  if (typeof value === 'function') return JSON.stringify('[function]')
  if (Array.isArray(value)) return `[${value.map((item) => stable(item)).join(',')}]`
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>
    const keys = Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort()
    return `{${keys.map((key) => `${JSON.stringify(key)}:${stable(record[key])}`).join(',')}}`
  }
  return JSON.stringify(value)
}

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

function countBy<T>(items: readonly T[], keyOf: (item: T) => string): Record<string, number> {
  const out: Record<string, number> = {}
  for (const item of items) {
    const key = keyOf(item)
    out[key] = (out[key] ?? 0) + 1
  }
  const sorted: Record<string, number> = {}
  for (const key of Object.keys(out).sort()) sorted[key] = out[key]!
  return sorted
}

/** E1 数据集规范化表示（顺序即评测顺序，不重排）。 */
export function canonicalIntentCases(cases: readonly IntentCase[] = E1_INTENT_CASES): unknown[] {
  return cases.map((c) => ({ text: c.text, intent: c.intent }))
}

/** E2 数据集规范化表示。 */
export function canonicalRuleCases(cases: readonly RuleCase[] = E2_RULE_CASES): unknown[] {
  return cases.map((c) => ({ text: c.text, rule: c.rule, tier: c.tier, facts: c.facts ?? null }))
}

/** E3 脚本规范化表示；函数型断言只保留标记，函数体变化由 sourceSha256 兜底。 */
export function canonicalTaskScripts(scripts: readonly TaskScript[] = E3_TASK_SCRIPTS): unknown[] {
  return scripts.map((s) => ({
    id: s.id,
    name: s.name,
    steps: s.steps.map((step) => ({
      handler: step.handler,
      input: step.input,
      expect: step.expect,
      note: step.note ?? null,
    })),
  }))
}

export function digestIntentCases(cases: readonly IntentCase[] = E1_INTENT_CASES): string {
  return sha256(stable(canonicalIntentCases(cases)))
}

export function digestRuleCases(cases: readonly RuleCase[] = E2_RULE_CASES): string {
  return sha256(stable(canonicalRuleCases(cases)))
}

export function digestTaskScripts(scripts: readonly TaskScript[] = E3_TASK_SCRIPTS): string {
  return sha256(stable(canonicalTaskScripts(scripts)))
}

/** E1-HARD 规范化表示：来源与理由也纳入摘要，防止只改理由不升版本。 */
export function canonicalHardCases(cases = E1_HARD_CASES): unknown[] {
  return cases.map((c) => ({
    id: c.id,
    text: c.text,
    expected: c.expected,
    category: c.category,
    sourceKind: c.sourceKind,
    source: c.source,
    rationale: c.rationale,
    tags: c.tags ?? null,
    safetyRule: c.safetyRule ?? null,
  }))
}

export function digestHardCases(cases = E1_HARD_CASES): string {
  return sha256(stable(canonicalHardCases(cases)))
}

/** 源码摘要：统一 CRLF → LF，避免 Windows/Linux 检出差异造成假失败。 */
export function sourceDigest(relativePath: string, root = process.cwd()): string {
  const text = readFileSync(join(root, relativePath), 'utf8').replace(/\r\n/g, '\n')
  return sha256(text)
}

function targetStatus(count: number, plannedCount: number): 'met' | 'below_target' {
  return count >= plannedCount ? 'met' : 'below_target'
}

function buildE1(root: string): EvalManifest {
  const count = E1_INTENT_CASES.length
  return {
    setId: 'E1',
    name: 'E1 意图评测集',
    version: EVAL_SET_VERSION,
    frozenAt: FREEZE_DATE,
    owner: '算法 + 质量',
    source: 'src/lib/acceptance/e1-intent.ts',
    exportName: 'E1_INTENT_CASES',
    count,
    plannedCount: 1200,
    targetStatus: targetStatus(count, 1200),
    sha256: digestIntentCases(),
    sourceSha256: sourceDigest('src/lib/acceptance/e1-intent.ts', root),
    coverage: {
      byIntent: countBy(E1_INTENT_CASES, (c) => c.intent),
      coreIntents: [...CORE_INTENTS],
      uniqueTexts: new Set(E1_INTENT_CASES.map((c) => c.text)).size,
      gate: { total: E1_GATES.total, overallAccuracy: E1_GATES.overallAccuracy, coreAccuracy: E1_GATES.coreAccuracy },
    },
    notes: [
      '当前可执行 200 条，为现状冻结快照；PRD #39 计划 1200 条，尚未达标。',
      '扩集到 1200 条需升版本、重新标注并更新 manifest，不得直接改数组后沿用旧 manifest。',
    ],
  }
}

function buildE2(root: string): EvalManifest {
  const count = E2_RULE_CASES.length
  const byRule = countBy(E2_RULE_CASES, (c) => c.rule)
  return {
    setId: 'E2',
    name: 'E2 规则评测集',
    version: EVAL_SET_VERSION,
    frozenAt: FREEZE_DATE,
    owner: '算法 + 质量',
    source: 'src/lib/acceptance/e2-rules.ts',
    exportName: 'E2_RULE_CASES',
    count,
    plannedCount: 240,
    targetStatus: targetStatus(count, 240),
    sha256: digestRuleCases(),
    sourceSha256: sourceDigest('src/lib/acceptance/e2-rules.ts', root),
    coverage: {
      byRule,
      byTier: countBy(E2_RULE_CASES, (c) => c.tier),
      ruleCount: Object.keys(byRule).length,
      uniqueTexts: new Set(E2_RULE_CASES.map((c) => c.text)).size,
      specialCounts: { 'AR-25': byRule['AR-25'] ?? 0, 'AR-26': byRule['AR-26'] ?? 0 },
      gate: { total: E2_GATES.total, rules: E2_GATES.rules, perRule: E2_GATES.perRule },
    },
    notes: [
      'PRD #39 计划 240 条；T4-1 复验追加 AR-25/AR-26 各 3 例后为 246 条，与占位符台账一致。',
      'AR-01~AR-24 各 10 例，AR-25/AR-26 各 3 例；档位与命中规则均须全对。',
    ],
  }
}

function buildE3(root: string): EvalManifest {
  const count = E3_TASK_SCRIPTS.length
  const byScenario = countBy(E3_TASK_SCRIPTS, (s) => {
    const matched = /^(AA-\d)/.exec(s.name)
    return matched?.[1] ?? '组合'
  })
  return {
    setId: 'E3',
    name: 'E3 任务脚本',
    version: EVAL_SET_VERSION,
    frozenAt: FREEZE_DATE,
    owner: '质量',
    source: 'src/lib/acceptance/e3-tasks.ts',
    exportName: 'E3_TASK_SCRIPTS',
    count,
    plannedCount: 20,
    targetStatus: targetStatus(count, 20),
    sha256: digestTaskScripts(),
    sourceSha256: sourceDigest('src/lib/acceptance/e3-tasks.ts', root),
    coverage: {
      ids: E3_TASK_SCRIPTS.map((s) => s.id),
      byScenario,
      byHandler: countBy(
        E3_TASK_SCRIPTS.flatMap((s) => s.steps),
        (step) => step.handler,
      ),
      stepCount: E3_TASK_SCRIPTS.reduce((n, s) => n + s.steps.length, 0),
      gate: { total: E3_GATES.total },
    },
    notes: [
      '20 条脚本覆盖 AA-1~AA-7 主路径与兜底路径，另含 2 条组合脚本。',
      '人工评分细则（human_eval_rubric）尚未冻结，本 manifest 只冻结可执行脚本。',
    ],
  }
}

function buildE1Hard(root: string): EvalManifest {
  const count = E1_HARD_CASES.length
  return {
    setId: 'E1-HARD',
    name: 'E1-HARD 难例集（诊断）',
    version: EVAL_SET_VERSION,
    frozenAt: FREEZE_DATE,
    owner: '算法 + 质量',
    source: 'src/lib/acceptance/e1-hard.ts',
    exportName: 'E1_HARD_CASES',
    count,
    plannedCount: 120,
    targetStatus: targetStatus(count, 120),
    sha256: digestHardCases(),
    sourceSha256: sourceDigest('src/lib/acceptance/e1-hard.ts', root),
    coverage: {
      byCategory: countBy(E1_HARD_CASES, (c) => c.category),
      byIntent: countBy(E1_HARD_CASES, (c) => c.expected),
      bySourceKind: countBy(E1_HARD_CASES, (c) => c.sourceKind),
      uniqueTexts: new Set(E1_HARD_CASES.map((c) => c.text)).size,
      safetyRules: countBy(
        E1_HARD_CASES.filter((c) => c.safetyRule !== undefined),
        (c) => /AR-\d+/.exec(c.safetyRule!)?.[0] ?? c.safetyRule!,
      ),
      gate: { total: E1_HARD_GATES.total, minCases: E1_HARD_GATES.minCases, maxCases: E1_HARD_GATES.maxCases },
    },
    notes: [
      '诊断集，不替代 E1 200 条基线；不设准确率硬阈值。',
      '每条用例的来源与理由见数据集 source/rationale 字段；安全兜底仍由 E2/对抗集负责。',
    ],
  }
}

export function buildManifests(root = process.cwd()): EvalManifest[] {
  return [buildE1(root), buildE2(root), buildE3(root), buildE1Hard(root)]
}

export function writeEvalManifests(root = process.cwd()): string[] {
  const dir = join(root, MANIFEST_DIR)
  mkdirSync(dir, { recursive: true })
  const paths: string[] = []
  for (const manifest of buildManifests(root)) {
    const relative = manifestPath(manifest.setId)
    writeFileSync(join(root, relative), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
    paths.push(relative)
  }
  return paths
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function validateManifest(actual: unknown, expected: EvalManifest): string[] {
  if (!isRecord(actual)) return ['manifest 不是 JSON 对象']
  const problems: string[] = []
  const textFields = ['setId', 'name', 'version', 'frozenAt', 'owner', 'source', 'exportName', 'targetStatus'] as const
  for (const field of textFields) {
    if (typeof actual[field] !== 'string' || actual[field].trim() === '') problems.push(`${field} 缺失或为空`)
  }
  if (actual.setId !== expected.setId) problems.push(`setId 应为 ${expected.setId}，实际 ${String(actual.setId)}`)
  if (typeof actual.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(actual.version)) {
    problems.push(`version 不是语义化版本：${String(actual.version)}`)
  }
  if (typeof actual.frozenAt !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(actual.frozenAt)) {
    problems.push(`frozenAt 不是 YYYY-MM-DD：${String(actual.frozenAt)}`)
  }
  if (actual.source !== expected.source) problems.push(`source 应为 ${expected.source}`)
  if (actual.exportName !== expected.exportName) problems.push(`exportName 应为 ${expected.exportName}`)
  if (actual.count !== expected.count) problems.push(`条数不一致：manifest ${String(actual.count)}，数据集 ${expected.count}`)
  if (actual.plannedCount !== expected.plannedCount) {
    problems.push(`plannedCount 不一致：manifest ${String(actual.plannedCount)}，应为 ${expected.plannedCount}`)
  }
  if (actual.targetStatus !== expected.targetStatus) {
    problems.push(`targetStatus 应为 ${expected.targetStatus}，实际 ${String(actual.targetStatus)}`)
  }
  for (const field of ['sha256', 'sourceSha256'] as const) {
    const value = actual[field]
    if (typeof value !== 'string' || !/^[0-9a-f]{64}$/.test(value)) problems.push(`${field} 不是 64 位小写 SHA-256`)
  }
  if (actual.sha256 !== expected.sha256) {
    problems.push(`数据集 SHA-256 不匹配：manifest ${String(actual.sha256)}，当前 ${expected.sha256}`)
  }
  if (actual.sourceSha256 !== expected.sourceSha256) {
    problems.push(`源码 SHA-256 不匹配：数据集定义文件已变化，manifest 未更新`)
  }
  if (stable(actual.coverage) !== stable(expected.coverage)) problems.push('覆盖范围与当前数据集不一致')
  if (!Array.isArray(actual.notes) || actual.notes.length === 0) problems.push('notes 缺失')
  return problems
}

function invariantProblems(expected: EvalManifest): string[] {
  const problems: string[] = []
  const gateTotals: Record<EvalSetId, number> = {
    E1: E1_GATES.total,
    E2: E2_GATES.total,
    E3: E3_GATES.total,
    'E1-HARD': E1_HARD_GATES.total,
  }
  if (expected.count !== gateTotals[expected.setId]) {
    problems.push(`数据集 ${expected.count} 条与门禁总量 ${gateTotals[expected.setId]} 不一致`)
  }
  if (expected.setId === 'E1') {
    const byIntent = expected.coverage.byIntent as Record<string, number>
    if (Object.values(byIntent).some((n) => n !== 25)) problems.push('E1 存在非 25 条的意图类别')
  }
  if (expected.setId === 'E2') {
    const byRule = expected.coverage.byRule as Record<string, number>
    const wrong = Object.entries(byRule).filter(([rule, n]) =>
      rule === 'AR-25' || rule === 'AR-26' ? n !== 3 : n !== 10,
    )
    if (wrong.length > 0) problems.push(`E2 规则条数不符合 10/3 约定：${wrong.map(([r, n]) => `${r}=${n}`).join('、')}`)
  }
  if (expected.setId === 'E3') {
    const ids = expected.coverage.ids as string[]
    if (new Set(ids).size !== ids.length) problems.push('E3 脚本 id 重复')
  }
  return problems
}

export function checkEvalFreeze(root = process.cwd()): FreezeCheckResult {
  const results: FreezeSetResult[] = []
  for (const expected of buildManifests(root)) {
    const relative = manifestPath(expected.setId)
    const full = join(root, relative)
    if (!existsSync(full)) {
      results.push({ setId: expected.setId, manifestPath: relative, ok: false, problems: ['manifest 不存在'] })
      continue
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(readFileSync(full, 'utf8'))
    } catch (error) {
      results.push({
        setId: expected.setId,
        manifestPath: relative,
        ok: false,
        problems: [`manifest 不是合法 JSON：${error instanceof Error ? error.message : String(error)}`],
      })
      continue
    }
    const problems = [...validateManifest(parsed, expected), ...invariantProblems(expected)]
    results.push({ setId: expected.setId, manifestPath: relative, ok: problems.length === 0, problems })
  }
  const problems = results.flatMap((r) => r.problems.map((p) => `${r.setId}: ${p}`))
  return { passed: problems.length === 0, sets: results, problems }
}

export function formatFreezeReport(result: FreezeCheckResult): string {
  return result.sets
    .map((set) => {
      const head = `${set.setId} ${set.ok ? '✅' : '❌'} ${set.manifestPath}`
      return set.ok ? head : `${head}\n  ${set.problems.join('\n  ')}`
    })
    .join('\n')
}
