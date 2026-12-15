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
  it('导出失败生成客服工单草稿，并给出截图 / 原文复制替代路径', async () => {
    const r = await recordExportFailure(db, { sessionId: 's-export', reason: 'PDF 渲染失败', at: AT })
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

  it('同一会话重复失败合并到同一工单', async () => {
    const first = await recordExportFailure(db, { sessionId: 's-export-2', at: AT })
    const second = await recordExportFailure(db, { sessionId: 's-export-2', at: new Date(AT.getTime() + 60000) })
    expect(second.merged).toBe(true)
    expect(second.ticket.id).toBe(first.ticket.id)
    expect(second.ticket.mergedCount).toBe(1)
    expect(second.notice).toContain('并入工单')
  })
})
