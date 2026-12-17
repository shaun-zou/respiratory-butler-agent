/**
 * 就诊 / 复诊文案分支（PB-3-未就诊文案 v1.0 §1/§4）。
 *
 * PB-3 与未知 cohort 用「就诊 / 计划就诊日期」；PB-1/2 保留「复诊 / 复诊日」。
 * 任何分支都保留「非诊断」「非医疗建议」，不改 guard 判定与阈值。
 */

import type { Cohort } from '@/lib/tracking/events'

/** 文案分支口径：PB-3 与未知都按「未就诊」中性处理 */
export type CopyCohort = Cohort | 'unknown'

export function copyCohort(cohort: Cohort | 'unknown' | null | undefined): CopyCohort {
  return cohort === 'PB-1' || cohort === 'PB-2' || cohort === 'PB-3' ? cohort : 'unknown'
}

/** 未就诊（PB-3 / 未知）：不出现「复诊」 */
export function isUntreated(cohort: CopyCohort): boolean {
  return cohort === 'PB-3' || cohort === 'unknown'
}

/** 复诊 / 就诊 用词 */
export function revisitWord(cohort: CopyCohort): '就诊' | '复诊' {
  return isUntreated(cohort) ? '就诊' : '复诊'
}

export interface VisitCopy {
  pageTitle: string
  subtitle: string
  printButton: string
  printHeader: string
  /** 日期字段与按钮 */
  dateLabel: string
  dateConfirm: string
  dateConfirmed: string
  /** 页脚统计字段 */
  timeRangeLabel: string
  usableNightsLabel: string
  lastUploadLabel: string
  adherenceLabel: string
  /** 板块标题 */
  eventsTitle: string
  questionsTitle: string
  /** 导出按钮 */
  exportJson: string
  exportFailure: string
  exportHint: string
  /** 导出抬头里的日期行名称与估算说明 */
  headerDateLabel: string
  estimateNote: string
}

export function visitCopy(cohort: CopyCohort): VisitCopy {
  const untreated = isUntreated(cohort)
  if (untreated) {
    return {
      pageTitle: '就诊材料',
      subtitle: '把这段时间的设备记录和症状整理给医生；日期还没定也可以先导出。',
      printButton: '打印就诊材料',
      printHeader: '就诊材料打印版 · 示例数据，待审核 · 数据来源：设备数据，非诊断结论。',
      dateLabel: '计划就诊日期（可选）',
      dateConfirm: '确认日期',
      dateConfirmed: '日期已确认',
      timeRangeLabel: '记录范围',
      usableNightsLabel: '有数据的夜晚数',
      lastUploadLabel: '最近上传',
      adherenceLabel: '使用达标情况',
      eventsTitle: '异常事件',
      questionsTitle: '想问医生的问题',
      exportJson: '导出给医生（JSON）',
      exportFailure: '演示：导出失败',
      exportHint: '至少勾选 1 项才能导出；不想给医生看的内容可以不勾。',
      headerDateLabel: '计划就诊日期',
      estimateNote: '按常见就诊间隔估算',
    }
  }
  return {
    pageTitle: '复诊材料',
    subtitle: '把这段时间的治疗情况整理给医生，复诊时带上。',
    printButton: '打印复诊材料',
    printHeader: '复诊材料打印版 · 示例数据，待审核 · 数据来源：设备数据，非诊断结论。',
    dateLabel: '复诊日',
    dateConfirm: '确认复诊日',
    dateConfirmed: '复诊日已确认',
    timeRangeLabel: '统计区间',
    usableNightsLabel: '有数据的夜晚数',
    lastUploadLabel: '最近上报',
    adherenceLabel: '使用达标情况',
    eventsTitle: '异常事件',
    questionsTitle: '待咨询问题',
    exportJson: '导出复诊材料（JSON）',
    exportFailure: '演示：导出失败',
    exportHint: '至少勾选 1 项才能导出；不想给医生看的内容可以不勾。',
    headerDateLabel: '复诊日',
    estimateNote: '按常见复诊间隔估算',
  }
}

/** 日期提示：PB-3 允许留空；PB-1/2 也允许暂不填，但确认前不推送 */
export function dateNotice(cohort: CopyCohort, estimatedDate: string | null): string {
  if (isUntreated(cohort)) {
    return estimatedDate
      ? `按常见就诊间隔估算为 ${estimatedDate}，日期可稍后确认；确认前不会导出或推送。`
      : '还没有明确的就诊日期，可以先留空直接导出。'
  }
  return estimatedDate
    ? `按常见复诊间隔估算为 ${estimatedDate}，请先确认复诊日；确认前不会导出或推送。`
    : '还没有明确的复诊日，可以先留空直接导出。'
}
