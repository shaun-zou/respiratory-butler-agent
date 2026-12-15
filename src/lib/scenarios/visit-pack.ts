/**
 * 复诊材料生成（FR-CHR-04 + FR-RPT-09，附加 1）。
 *
 * 使用概况 + 指标趋势 + 异常事件清单 + 待咨询问题清单。
 * 硬约束：字段逐项可见可勾选；含「数据来源：设备端口径，非诊断结论」；身份字段默认脱敏；
 * 带 AI 属性标识与非医疗建议字样（AC-06）。
 * Phase 1 导出：打印版 HTML（浏览器打印为 PDF）+ 结构化 JSON（DP-02）。
 */

import { computeCompliance, formatUsage, type NightMetrics } from '@/lib/rules/metrics'
import type { NightEvent } from '@/lib/rules/events'
import { placeholder, renderValue } from '@/lib/placeholder'

export const DATA_SOURCE_STATEMENT = '数据来源：设备端口径，非诊断结论。'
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
  /** 用户勾选的字段 label；缺省全选 */
  selectedFields?: string[]
  ruleVersion?: string
}

export interface VisitPack {
  title: string
  generatedAt: string
  /** 身份字段默认脱敏 */
  identity: { masked: string }
  sections: VisitPackSection[]
  sourceStatement: string
  aiDisclosure: string
  selectableFields: string[]
  layout: { text: string; badge: '示例' | null }
  ruleVersion: string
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
  const generatedAt = input.generatedAt ?? new Date()
  const selected = new Set(input.selectedFields ?? [])
  const allSelected = input.selectedFields === undefined
  const isSelected = (label: string) => allSelected || selected.has(label)

  const sorted = [...input.nights].sort((a, b) => a.nightDate.localeCompare(b.nightDate))
  const usable = sorted.filter((n) => n.quality === 'A' || n.quality === 'B')
  const compliance = computeCompliance(usable.map((n) => ({ adherenceOk: n.adherenceOk, quality: n.quality })))
  const avgUsage =
    usable.length === 0 ? null : Math.round(usable.reduce((a, n) => a + n.usageMinutes, 0) / usable.length)

  const from = sorted[0]?.nightDate ?? ''
  const to = sorted[sorted.length - 1]?.nightDate ?? ''

  const overview: VisitPackSection = {
    key: 'overview',
    title: '使用概况',
    rows: [
      {
        label: '统计区间',
        value: from === '' ? '暂无数据' : from === to ? from : `${from} 至 ${to}`,
        selected: isSelected('统计区间'),
      },
      { label: '有效样本晚数', value: `${usable.length} 晚`, selected: isSelected('有效样本晚数') },
      {
        label: '平均使用时长',
        value: avgUsage === null ? '暂无数据' : formatUsage(avgUsage),
        selected: isSelected('平均使用时长'),
      },
      {
        label: '依从性',
        value:
          compliance.countedNights === 0
            ? '暂无数据'
            : `${compliance.adherentNights}/${compliance.countedNights} 晚达标（${Math.round(compliance.ratio * 100)}%）`,
        selected: isSelected('依从性'),
      },
      {
        label: '设备',
        value: input.device ? `${input.device.model} / 固件 ${input.device.firmware}` : '未提供',
        selected: isSelected('设备'),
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
      }｜数据质量 ${n.quality}`,
      selected: isSelected(n.nightDate),
    })),
  }

  const events = input.events ?? []
  const eventRows: VisitPackRow[] =
    events.length === 0
      ? [{ label: '异常事件', value: '本区间未识别到异常事件', selected: true }]
      : events.map((e) => ({
          label: `${e.nightDate} ${eventLabel(e.type)}`,
          value: `${e.startTs.toISOString().slice(11, 16)}–${e.endTs.toISOString().slice(11, 16)}｜状态 ${
            e.status === 'confirmed' ? '已确认' : '待复核'
          }`,
          selected: isSelected(`${e.nightDate} ${eventLabel(e.type)}`),
        }))

  const questions = input.questions ?? []
  const questionRows: VisitPackRow[] =
    questions.length === 0
      ? [{ label: '待咨询问题', value: '暂无', selected: true }]
      : questions.map((q, i) => ({ label: `问题 ${i + 1}`, value: q, selected: isSelected(`问题 ${i + 1}`) }))

  const sections: VisitPackSection[] = [overview, trend, { key: 'events', title: '异常事件清单', rows: eventRows }, { key: 'questions', title: '待咨询问题清单', rows: questionRows }]

  const identity = { masked: maskIdentity(input.userId) }
  const layout = renderValue(VISIT_PACK_LAYOUT)

  const pack: Omit<VisitPack, 'html'> = {
    title: '复诊材料',
    generatedAt: generatedAt.toISOString(),
    identity,
    sections,
    sourceStatement: DATA_SOURCE_STATEMENT,
    aiDisclosure: AI_DISCLOSURE,
    selectableFields: sections.flatMap((s) => s.rows.map((r) => r.label)),
    layout: { text: layout.text, badge: layout.badge },
    ruleVersion: input.ruleVersion ?? 'v1',
  }

  return { ...pack, html: renderVisitPackHtml(pack) }
}

/** 打印版 HTML：A4 版式，浏览器打印即导出 PDF */
export function renderVisitPackHtml(pack: Omit<VisitPack, 'html'>): string {
  const esc = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

  const sections = pack.sections
    .map(
      (s) =>
        `<section><h2>${esc(s.title)}</h2><table>${s.rows
          .map(
            (r) =>
              `<tr><td class="chk"><input type="checkbox" ${r.selected ? 'checked' : ''} disabled></td><td class="label">${esc(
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
    '@page { size: A4; margin: 16mm; }',
    'body { font-family: system-ui, "PingFang SC", "Microsoft YaHei", sans-serif; color: #111; }',
    'h1 { font-size: 20px; margin: 0 0 4px; }',
    'h2 { font-size: 15px; margin: 16px 0 6px; }',
    'table { width: 100%; border-collapse: collapse; font-size: 12px; }',
    'td { border-bottom: 1px solid #ddd; padding: 4px 6px; vertical-align: top; }',
    'td.chk { width: 22px; } td.label { width: 28%; color: #555; }',
    '.meta { font-size: 12px; color: #555; }',
    '.badge { display: inline-block; border: 1px solid #999; border-radius: 3px; padding: 0 4px; font-size: 11px; }',
    '.note { margin-top: 12px; font-size: 12px; }',
    '</style></head><body>',
    `<h1>${esc(pack.title)}</h1>`,
    `<p class="meta">用户 ${esc(pack.identity.masked)}｜生成时间 ${esc(pack.generatedAt)}｜规则版本 ${esc(pack.ruleVersion)}｜版式 ${esc(pack.layout.text)}${
      pack.layout.badge ? ` <span class="badge">${esc(pack.layout.badge)}</span>` : ''
    }</p>`,
    sections,
    `<p class="note">${esc(pack.sourceStatement)}</p>`,
    `<p class="note">${esc(pack.aiDisclosure)}</p>`,
    '</body></html>',
  ].join('')
}

/** 结构化导出（DP-02）：只导出勾选字段 */
export function exportVisitPackJson(pack: VisitPack): string {
  return JSON.stringify(
    {
      title: pack.title,
      generatedAt: pack.generatedAt,
      identity: pack.identity,
      ruleVersion: pack.ruleVersion,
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
