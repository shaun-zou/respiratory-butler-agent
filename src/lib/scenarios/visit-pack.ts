/**
 * 就诊 / 复诊材料生成（FR-CHR-04 + FR-RPT-09，附加 1）。
 *
 * 使用概况 + 指标趋势 + 异常事件 + 想问医生的问题（PB-3）/ 待咨询问题（PB-1/2）。
 * 硬约束：字段逐项可见可勾选；含「数据来源：设备数据，非诊断结论」；身份字段默认脱敏；
 * 带 AI 属性标识与非医疗建议字样（AC-06）。
 * 文案按 cohort 分支（PB-3 / 未知 = 就诊；PB-1/2 = 复诊），见 PB-3-未就诊文案 §4。
 */

import { computeCompliance, formatUsage, type NightMetrics } from '@/lib/rules/metrics'
import type { NightEvent } from '@/lib/rules/events'
import { placeholder, renderValue } from '@/lib/placeholder'
import { defaultRegistry } from '@/lib/rules/thresholds'
import { copyCohort, dateNotice, isUntreated, visitCopy, type CopyCohort } from '@/lib/copy/visit-copy'

export const DATA_SOURCE_STATEMENT = '数据来源：设备数据，非诊断结论。'
export const AI_DISCLOSURE = '本材料由健康管理助手整理，属于健康管理信息，非医疗建议。'

/** 版式仍是占位（修订稿 #18：门诊可用性验证前先出 1–2 页模板） */
export const VISIT_PACK_LAYOUT = placeholder('1–2 页模板', {
  key: 'visit_pack_layout',
  replaceWhen: '门诊可用性验证',
  owner: '产品 + 医学顾问',
})

export interface VisitPackRow {
  label: string
  value: string
  /** 是否勾选导出 */
  selected: boolean
}

/** 身份字段默认脱敏，且默认不勾选（AC-31：0 例默认全选） */
export const IDENTITY_FIELD = '身份信息'

/** 敏感字段默认不勾选，由用户逐项开启（FR-CHR-04 / AC-31） */
export const SENSITIVE_FIELDS = ['体重', '饮酒', '情绪'] as const

const DEFAULT_UNSELECTED = [IDENTITY_FIELD, ...SENSITIVE_FIELDS]

/** 无明确复诊日时的处方周期估算（天） */
export const DEFAULT_PRESCRIPTION_DAYS = 30

export interface RevisitPlan {
  date: string | null
  /** 是否由处方周期估算 */
  estimated: boolean
  /** 用户是否已确认复诊日 / 就诊日期 */
  confirmed: boolean
  /** 确认前不推送、不导出（FR-CHR-04）；PB-3 允许日期留空直接导出 */
  canPush: boolean
  note: string
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/** 复诊日 / 计划就诊日期：有明确日期即用；没有则按常见间隔估算 */
export function planRevisit(input: {
  explicitDate?: string | null
  latestNightDate?: string | null
  prescriptionDays?: number
  confirmed?: boolean
  cohort?: CopyCohort
}): RevisitPlan {
  const cohort = copyCohort(input.cohort)
  const untreated = isUntreated(cohort)
  if (input.explicitDate) {
    return {
      date: input.explicitDate,
      estimated: false,
      confirmed: true,
      canPush: true,
      note: untreated ? '已按明确的计划就诊日期准备材料。' : '已按明确的复诊日准备材料。',
    }
  }
  const latest = input.latestNightDate ?? null
  if (latest === null) {
    return {
      date: null,
      estimated: true,
      confirmed: false,
      // PB-3 日期可选：没有数据也能先导出，日期行留空
      canPush: untreated,
      note: untreated ? '还没有可用的夜间数据，按常见就诊间隔估算后再确认，或直接留空导出。' : '还没有可用数据，无法估算复诊日。',
    }
  }
  const date = addDays(latest, input.prescriptionDays ?? DEFAULT_PRESCRIPTION_DAYS)
  const confirmed = input.confirmed === true
  return {
    date,
    estimated: true,
    confirmed,
    canPush: untreated ? true : confirmed,
    note: confirmed
      ? untreated
        ? '就诊日期已确认，可以导出材料。'
        : '复诊日已确认，可以导出材料。'
      : dateNotice(cohort, date),
  }
}

export interface VisitPackSection {
  key: string
  title: string
  rows: VisitPackRow[]
}

export interface VisitPackInput {
  userId: string
  nights: NightMetrics[]
  events?: NightEvent[]
  questions?: string[]
  device?: { model: string; firmware: string } | null
  generatedAt?: Date
  /** 用户勾选的字段 label；缺省按默认勾选（敏感字段与身份字段不勾选） */
  selectedFields?: string[]
  ruleVersion?: string
  /** 最近一次设备上报时间（页脚口径，与晨间摘要一致） */
  lastUpdate?: string | null
  /** 是否展示主观记录板块（体重 / 饮酒 / 情绪，默认不勾选） */
  includeSubjective?: boolean
  subjective?: { weight?: string | null; alcohol?: string | null; mood?: string | null }
  /** 明确复诊日；缺省按处方周期估算并等待用户确认 */
  revisitDate?: string | null
  revisitConfirmed?: boolean
  prescriptionDays?: number
  /** 文案分支：PB-3 / 未知 = 就诊；PB-1/2 = 复诊 */
  cohort?: CopyCohort
}

export interface VisitPack {
  title: string
  /** 页面副标题、打印按钮、日期字段等分支文案 */
  copy: ReturnType<typeof visitCopy>
  generatedAt: string
  /** 身份字段默认脱敏 */
  identity: { masked: string }
  sections: VisitPackSection[]
  sourceStatement: string
  aiDisclosure: string
  selectableFields: string[]
  /** 默认勾选字段（敏感字段与身份字段不在其中） */
  defaultSelectedFields: string[]
  /** 敏感字段，默认不勾选 */
  sensitiveFields: string[]
  revisit: RevisitPlan
  layout: { text: string; badge: '示例' | null }
  ruleVersion: string
  /**
   * 打印固定页脚（Q6 / FR-RPT-09）：无论用户勾选了哪些字段都输出，
   * 单字段 PDF 也要能追溯到样本数、最近上报与规则版本。
   */
  printFooter: { samples: string; lastUpdate: string; ruleVersion: string }
  /** 打印版 HTML（可由浏览器打印为 PDF） */
  html: string
}

/** 身份脱敏：只保留首尾各 2 位 */
export function maskIdentity(userId: string): string {
  const chars = [...userId]
  if (chars.length < 6) return '***'
  return `${chars.slice(0, 2).join('')}***${chars.slice(-2).join('')}`
}

function eventLabel(type: string): string {
  const map: Record<string, string> = {
    leak_spike: '漏气升高',
    ahi_spike: '呼吸事件升高',
    spo2_drop: '血氧下降',
    interruption: '佩戴中断',
    short_usage: '使用时长不足',
  }
  return map[type] ?? type
}

export function buildVisitPack(input: VisitPackInput): VisitPack {
  const cohort = copyCohort(input.cohort)
  const copy = visitCopy(cohort)
  const generatedAt = input.generatedAt ?? new Date()
  const selected = new Set(input.selectedFields ?? [])
  const isDefaultSelected = (label: string) => !DEFAULT_UNSELECTED.includes(label)
  // AC-31：默认不全选——身份与敏感字段默认不勾选；显式传入时只按用户勾选
  const isSelected = (label: string) =>
    input.selectedFields === undefined ? isDefaultSelected(label) : selected.has(label)

  const sorted = [...input.nights].sort((a, b) => a.nightDate.localeCompare(b.nightDate))
  const usable = sorted.filter((n) => n.quality === 'A' || n.quality === 'B')
  const compliance = computeCompliance(usable.map((n) => ({ adherenceOk: n.adherenceOk, quality: n.quality })))
  const avgUsage =
    usable.length === 0 ? null : Math.round(usable.reduce((a, n) => a + n.usageMinutes, 0) / usable.length)

  const from = sorted[0]?.nightDate ?? ''
  const to = sorted[sorted.length - 1]?.nightDate ?? ''
  const identity = { masked: maskIdentity(input.userId) }

  const overview: VisitPackSection = {
    key: 'overview',
    title: '使用概况',
    rows: [
      {
        label: copy.timeRangeLabel,
        value: from === '' ? '暂无数据' : from === to ? from : `${from} 至 ${to}`,
        selected: isSelected(copy.timeRangeLabel),
      },
      { label: copy.usableNightsLabel, value: `${usable.length} 晚`, selected: isSelected(copy.usableNightsLabel) },
      { label: copy.lastUploadLabel, value: input.lastUpdate ?? '未提供', selected: isSelected(copy.lastUploadLabel) },
      {
        label: '平均使用时长',
        value: avgUsage === null ? '暂无数据' : formatUsage(avgUsage),
        selected: isSelected('平均使用时长'),
      },
      {
        label: copy.adherenceLabel,
        value:
          compliance.countedNights === 0
            ? '暂无数据'
            : `${compliance.adherentNights}/${compliance.countedNights} 晚达标（${Math.round(compliance.ratio * 100)}%）`,
        selected: isSelected(copy.adherenceLabel),
      },
      {
        label: '设备',
        value: input.device ? `${input.device.model} / 固件 ${input.device.firmware}` : '未提供',
        selected: isSelected('设备'),
      },
      {
        label: IDENTITY_FIELD,
        value: `已脱敏 ${identity.masked}`,
        selected: isSelected(IDENTITY_FIELD),
      },
    ],
  }

  const trend: VisitPackSection = {
    key: 'trend',
    title: '指标趋势',
    rows: sorted.map((n) => ({
      label: n.nightDate,
      value: `使用 ${formatUsage(n.usageMinutes)}｜AHI ${n.ahi === null ? '无有效数据' : n.ahi}｜漏气 P95 ${
        n.leakP95 === null ? '无有效数据' : `${n.leakP95} L/min`
      }｜数据完整度 ${n.quality}`,
      selected: isSelected(n.nightDate),
    })),
  }

  const events = input.events ?? []
  const eventRows: VisitPackRow[] =
    events.length === 0
      ? [{ label: copy.eventsTitle, value: '本区间未识别到异常事件', selected: isSelected(copy.eventsTitle) }]
      : events.map((e) => ({
          label: `${e.nightDate} ${eventLabel(e.type)}`,
          value: `${e.startTs.toISOString().slice(11, 16)}–${e.endTs.toISOString().slice(11, 16)}｜状态 ${
            e.status === 'confirmed' ? '已确认' : '待核实'
          }`,
          selected: isSelected(`${e.nightDate} ${eventLabel(e.type)}`),
        }))

  const questions = input.questions ?? []
  const questionRows: VisitPackRow[] =
    questions.length === 0
      ? [{ label: copy.questionsTitle, value: '暂无', selected: isSelected(copy.questionsTitle) }]
      : questions.map((q, i) => ({ label: `问题 ${i + 1}`, value: q, selected: isSelected(`问题 ${i + 1}`) }))

  const sections: VisitPackSection[] = [
    overview,
    trend,
    { key: 'events', title: copy.eventsTitle, rows: eventRows },
    { key: 'questions', title: copy.questionsTitle, rows: questionRows },
  ]

  // 敏感字段默认不勾选，用户逐项开启后才出站（FR-CHR-04 / AC-31）
  if (input.includeSubjective === true) {
    sections.push({
      key: 'subjective',
      title: '主观记录（默认不勾选）',
      rows: [
        { label: '体重', value: input.subjective?.weight ?? '未提供', selected: isSelected('体重') },
        { label: '饮酒', value: input.subjective?.alcohol ?? '未提供', selected: isSelected('饮酒') },
        { label: '情绪', value: input.subjective?.mood ?? '未提供', selected: isSelected('情绪') },
      ],
    })
  }

  const layout = renderValue(VISIT_PACK_LAYOUT)
  const selectableFields = sections.flatMap((s) => s.rows.map((r) => r.label))
  const revisit = planRevisit({
    explicitDate: input.revisitDate,
    latestNightDate: to === '' ? null : to,
    prescriptionDays: input.prescriptionDays,
    confirmed: input.revisitConfirmed,
    cohort,
  })

  const pack: Omit<VisitPack, 'html'> = {
    title: copy.pageTitle,
    copy,
    generatedAt: generatedAt.toISOString(),
    identity,
    sections,
    sourceStatement: DATA_SOURCE_STATEMENT,
    aiDisclosure: AI_DISCLOSURE,
    selectableFields,
    defaultSelectedFields: selectableFields.filter(isDefaultSelected),
    sensitiveFields: [...SENSITIVE_FIELDS],
    revisit,
    layout: { text: layout.text, badge: layout.badge },
    ruleVersion: input.ruleVersion ?? defaultRegistry.ruleVersion,
    printFooter: {
      samples: `${usable.length} 晚`,
      lastUpdate: input.lastUpdate ?? '未上报',
      ruleVersion: input.ruleVersion ?? defaultRegistry.ruleVersion,
    },
  }

  return { ...pack, html: renderVisitPackHtml(pack) }
}

/** 打印版 HTML：A4 版式，浏览器打印即导出 PDF；只输出用户勾选的字段 */
export function renderVisitPackHtml(pack: Omit<VisitPack, 'html'>): string {
  const esc = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

  // 打印版只出勾选字段：未勾选身份/体重/饮酒/情绪等一律不落到纸面（AC-31）
  const selectedRows = (section: VisitPackSection) => section.rows.filter((r) => r.selected)
  const printedSections = pack.sections.filter((section) => selectedRows(section).length > 0)
  const identitySelected = pack.sections.some((section) =>
    section.rows.some((row) => row.label === IDENTITY_FIELD && row.selected),
  )

  const sections = printedSections
    .map(
      (s) =>
        `<section><h2>${esc(s.title)}</h2><table>${selectedRows(s)
          .map(
            (r) =>
              `<tr><td class="chk"><input type="checkbox" checked disabled></td><td class="label">${esc(
                r.label,
              )}</td><td class="value">${esc(r.value)}</td></tr>`,
          )
          .join('')}</table></section>`,
    )
    .join('')

  return [
    '<!doctype html>',
    '<html lang="zh-CN"><head><meta charset="utf-8">',
    `<title>${esc(pack.title)}</title>`,
    '<style>',
    '@page { size: A4; margin: 12mm; }',
    'body { font-family: system-ui, "PingFang SC", "Microsoft YaHei", sans-serif; color: #111; font-size: 11px; }',
    'h1 { font-size: 16px; margin: 0 0 2px; }',
    'h2 { font-size: 12px; margin: 8px 0 2px; }',
    'section { break-inside: avoid; }',
    'table { width: 100%; border-collapse: collapse; font-size: 10.5px; }',
    'td { border-bottom: 1px solid #e5e5e5; padding: 2px 4px; line-height: 1.25; vertical-align: top; }',
    'td.chk { width: 14px; } td.label { width: 26%; color: #555; }',
    '.meta { font-size: 9.5px; color: #555; margin: 1px 0; }',
    '.badge { display: inline-block; border: 1px solid #999; border-radius: 3px; padding: 0 4px; font-size: 9px; }',
    '.note { margin: 6px 0 0; font-size: 9.5px; }',
    // 固定页脚：position: fixed 在打印时每页重复出现，保证单字段 PDF 也有口径
    'body { padding-bottom: 10mm; }',
    '.page-footer { position: fixed; bottom: 0; left: 0; right: 0; border-top: 1px solid #ddd; padding-top: 2px; font-size: 9px; color: #555; }',
    '</style></head><body>',
    `<h1>${esc(pack.title)}</h1>`,
    `<p class="meta">${identitySelected ? `用户 ${esc(pack.identity.masked)}｜` : ''}生成时间 ${esc(
      pack.generatedAt,
    )}｜计算方式版本 ${esc(pack.ruleVersion)}｜示例数据，待审核｜版式 ${esc(pack.layout.text)}${
      pack.layout.badge ? ` <span class="badge">${esc(pack.layout.badge)}</span>` : ''
    }</p>`,
    pack.revisit.date
      ? `<p class="meta">${esc(pack.copy.headerDateLabel)} ${esc(pack.revisit.date)}${
          pack.revisit.estimated
            ? `（${esc(pack.copy.estimateNote)}，${pack.revisit.confirmed ? '已确认' : '待确认'}）`
            : ''
        }</p>`
      : '',
    sections,
    `<p class="note">${esc(pack.sourceStatement)}</p>`,
    `<p class="note">${esc(pack.aiDisclosure)}</p>`,
    `<footer class="page-footer">样本数 ${esc(pack.printFooter.samples)}｜最近上报 ${esc(
      pack.printFooter.lastUpdate,
    )}｜计算方式版本 ${esc(pack.printFooter.ruleVersion)}</footer>`,
    '</body></html>',
  ].join('')
}

/**
 * 打印版式估算（A4 1–2 页，FR-RPT-09）。
 *
 * 与 renderVisitPackHtml 的打印样式常量保持同一口径，供回归测试锁定页数；
 * 只统计勾选字段所在的行与板块。
 */
export const PRINT_LAYOUT = {
  pageHeightMm: 297,
  marginMm: 12,
  headerMm: 20,
  sectionHeaderMm: 6,
  rowMm: 4.6,
  noteMm: 5,
  /** 固定页脚（样本数 / 最近上报 / 规则版本） */
  footerMm: 8,
} as const

export function estimatePrintPages(pack: Omit<VisitPack, 'html'>): number {
  const printedSections = pack.sections.filter((s) => s.rows.some((r) => r.selected))
  const rows = printedSections.reduce((n, s) => n + s.rows.filter((r) => r.selected).length, 0)
  const usableMm = PRINT_LAYOUT.pageHeightMm - PRINT_LAYOUT.marginMm * 2
  const heightMm =
    PRINT_LAYOUT.headerMm +
    printedSections.length * PRINT_LAYOUT.sectionHeaderMm +
    rows * PRINT_LAYOUT.rowMm +
    PRINT_LAYOUT.noteMm * 2 +
    PRINT_LAYOUT.footerMm
  return Math.max(1, Math.ceil(heightMm / usableMm))
}

/** 结构化导出（DP-02）：只导出勾选字段 */
export function exportVisitPackJson(pack: VisitPack): string {
  return JSON.stringify(
    {
      title: pack.title,
      generatedAt: pack.generatedAt,
      identity: pack.identity,
      ruleVersion: pack.ruleVersion,
      revisit: pack.revisit,
      sections: pack.sections.map((s) => ({
        key: s.key,
        title: s.title,
        rows: s.rows.filter((r) => r.selected),
      })),
      sourceStatement: pack.sourceStatement,
      aiDisclosure: pack.aiDisclosure,
    },
    null,
    2,
  )
}

export interface VisitPackPreviewState {
  pack: Omit<VisitPack, 'html'>
  selectedCount: number
  canExport: boolean
}

/**
 * 预览接口返回校验（PG-15）。
 *
 * GET 5xx / 非 JSON / 缺 pack.sections 时抛可读错误，页面据此展示重试与返回出口，
 * 不允许把空对象直接塞进状态后在渲染期读 sections 崩整页。
 */
export function parseVisitPackPreview(status: number, body: unknown): VisitPackPreviewState {
  if (status < 200 || status >= 300) throw new Error('visit-pack 预览接口返回错误')
  const data = body as Partial<VisitPackPreviewState> | null
  const pack = data?.pack
  if (!pack || !Array.isArray(pack.sections)) throw new Error('visit-pack 预览数据不完整')
  return {
    pack,
    selectedCount: typeof data?.selectedCount === 'number' ? data.selectedCount : 0,
    canExport: data?.canExport === true,
  }
}

