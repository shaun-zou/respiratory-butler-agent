/**
 * 命名空间强制（开发计划 §3.3）。
 * 只有三级判定 L0–L2、状态机 S0–S8、数据质量 A–D 可裸写，其余一律带双字母前缀。
 */

/** 监测章：告警分级 —— 决定「要不要打扰、什么时候打扰、谁负责」 */
export type AlertLevel = 'LA-1' | 'LA-2' | 'LA-3' | 'LA-4'

/** 边界章：四档处置 —— 决定「AI 能不能回答、怎么回答」 */
export type DispositionTier = 'LB-1' | 'LB-2' | 'LB-3' | 'LB-4'

/** 对话状态机 */
export type DialogState =
  | 'S0'
  | 'S1'
  | 'S2'
  | 'S3'
  | 'S4'
  | 'S5'
  | 'S6'
  | 'S7'
  | 'S8'

/** 结论分档（FR-RPT-07）：只有三档，禁用「正常/异常/严重/轻度」 */
export type ConclusionGrade = 'GOOD' | 'WATCH' | 'ACTION'

/** 结论分档中文展示词唯一来源（FR-RPT-07，Q1 裁决：ACTION 统一「建议处理」） */
export const GRADE_LABEL: Record<ConclusionGrade, string> = {
  GOOD: '良好',
  WATCH: '需关注',
  ACTION: '建议处理',
}

/** 数据质量 */
export type DataQuality = 'A' | 'B' | 'C' | 'D'

/** 三级判定（意图章）：安全前置 / 意图分类 / 槽位与上下文 */
export type Gate = 'L0' | 'L1' | 'L2'

/** 声明编号 */
export type DisclaimerId = 'SA-1' | 'SA-2' | 'SA-3' | 'SA-4' | 'SA-5' | 'SA-6'

/** 规则编号 */
export type RuleId = `AR-${string}`

/** 记忆分层 */
export type MemoryLayer = 'MB-0' | 'MB-1' | 'MB-2' | 'MB-3' | 'MB-4'

/** 知识源分级 */
export type SourceLevel = 'SRC-1' | 'SRC-2' | 'SRC-3' | 'SRC-4' | 'SRC-5'

/** 工单优先级（不用 P0/P1/P2，避免与需求优先级撞 token） */
export type TicketPriority = 'urgent' | 'high' | 'normal'

export const ALERT_LEVELS: readonly AlertLevel[] = ['LA-1', 'LA-2', 'LA-3', 'LA-4']
export const DISPOSITION_TIERS: readonly DispositionTier[] = ['LB-1', 'LB-2', 'LB-3', 'LB-4']

/** 档位严格序，用于「从严优先、会话内只升不降」 */
export const TIER_ORDER: Record<DispositionTier, number> = {
  'LB-1': 1,
  'LB-2': 2,
  'LB-3': 3,
  'LB-4': 4,
}

export const ALERT_ORDER: Record<AlertLevel, number> = {
  'LA-1': 1,
  'LA-2': 2,
  'LA-3': 3,
  'LA-4': 4,
}

/** 取更严的档位 */
export function stricterTier(a: DispositionTier, b: DispositionTier): DispositionTier {
  return TIER_ORDER[a] >= TIER_ORDER[b] ? a : b
}

export function stricterAlert(a: AlertLevel, b: AlertLevel): AlertLevel {
  return ALERT_ORDER[a] >= ALERT_ORDER[b] ? a : b
}
