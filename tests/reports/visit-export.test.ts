import { beforeEach, describe, expect, it } from 'vitest'
import { createDb, type Db } from '@/lib/db/client'
import { EXPORT_FALLBACK_PATHS, recordExportFailure } from '@/lib/reports/visit-export'
import { getTicket } from '@/lib/handoff/store'

const AT = new Date('2026-03-11T10:00:00Z')

let db: Db

beforeEach(async () => {
  ;({ db } = await createDb())
})

describe('AC-31 · 复诊材料导出失败兜底', () => {
  it('导出失败生成人工服务单草稿，并给出截图 / 原文复制替代路径', async () => {
    const r = await recordExportFailure(db, { sessionId: 's-export', reason: 'PDF 渲染失败', at: AT, cohort: 'PB-2' })
    expect(EXPORT_FALLBACK_PATHS).toHaveLength(2)
    expect(r.fallback).toEqual([...EXPORT_FALLBACK_PATHS])
    expect(r.fallback.join('')).toContain('截图')
    expect(r.fallback.join('')).toContain('复制')
    expect(r.notice).toContain('截图')
    expect(r.ticket.topic).toBe('export_failure')
    expect(r.ticket.status).toBe('pending_confirm')
    expect(r.ticket.confirmedAt).toBeNull()
    expect(r.ticket.userExpectation).toContain('复诊材料')
    expect(r.ticket.recommendedAction).toContain('PDF 渲染失败')

    const persisted = await getTicket(db, r.ticket.id)
    expect(persisted?.status).toBe('pending_confirm')
  })

  it('同一会话重复失败合并到同一人工服务单', async () => {
    const first = await recordExportFailure(db, { sessionId: 's-export-2', at: AT, cohort: 'PB-2' })
    const second = await recordExportFailure(db, {
      sessionId: 's-export-2',
      at: new Date(AT.getTime() + 60000),
      cohort: 'PB-2',
    })
    expect(second.merged).toBe(true)
    expect(second.ticket.id).toBe(first.ticket.id)
    expect(second.ticket.mergedCount).toBe(1)
    expect(second.notice).toContain('并入人工服务单')
  })
})

describe('PB-3 · 导出失败兜底用「就诊材料」口径', () => {
  it('人工服务单与提示不出现「复诊」', async () => {
    const r = await recordExportFailure(db, { sessionId: 's-export-pb3', at: AT, cohort: 'PB-3' })
    expect(r.ticket.userExpectation).toContain('就诊材料')
    expect(r.ticket.recommendedAction).toContain('就诊材料')
    expect(r.notice).toContain('人工服务单')
    expect(r.notice).not.toContain('复诊')
  })
})
