/**
 * 数据留存期（修订稿 §4 9.3、Q-HO-09，2026-12-20 负责人确认）。
 *
 * - 工单：1 年（台账 ticket_retention）
 * - 危机记录：3 年
 * - MC-4 敏感记忆：≥18 个月（台账 mb4_retention）
 *
 * 改值须同步占位符台账并升 RULE_VERSION（修订稿 §7.3）。
 */

/** 工单留存期（年） */
export const TICKET_RETENTION_YEARS = 1
/** 危机记录留存期（年） */
export const CRISIS_RETENTION_YEARS = 3
/** MC-4 敏感记忆留存期下限（月，合规允许的最短值 18 个月） */
export const MB4_RETENTION_MONTHS = 18

export const RETENTION_POLICY = {
  ticketYears: TICKET_RETENTION_YEARS,
  crisisYears: CRISIS_RETENTION_YEARS,
  mb4Months: MB4_RETENTION_MONTHS,
} as const
