import { describe, expect, it } from 'vitest'
import { FIRST_CHUNK_MAX, encodeEvent, splitFirstChunk, STAGE_TEXT } from '@/lib/chat/stream'

describe('D-08 · 流式首段切分（FR-CHAT-04）', () => {
  it('短回答不分片，原文完全一致', () => {
    const text = '漏气多数是面罩没有贴合。先调头带。'
    const { first, rest } = splitFirstChunk(text)
    expect(rest).toBe('')
    expect(first).toBe(text)
  })

  it('长回答首段 ≤120 字且不丢字', () => {
    const text = `${'一'.repeat(100)}。${'二'.repeat(100)}。`
    const { first, rest } = splitFirstChunk(text)
    expect(first.length).toBeLessThanOrEqual(FIRST_CHUNK_MAX)
    expect(first.endsWith('。')).toBe(true)
    expect(first + rest).toBe(text)
  })

  it('无标点时按 120 字硬切，仍不丢字', () => {
    const text = '三'.repeat(300)
    const { first, rest } = splitFirstChunk(text)
    expect(first).toHaveLength(120)
    expect(first + rest).toBe(text)
  })

  it('事件按 NDJSON 编码，一行一个事件', () => {
    const bytes = encodeEvent({ type: 'stage', stage: 'reading_data', text: STAGE_TEXT.reading_data })
    const decoded = new TextDecoder().decode(bytes)
    expect(decoded.endsWith('\n')).toBe(true)
    expect(decoded.split('\n').filter(Boolean)).toHaveLength(1)
    expect(JSON.parse(decoded.trim()).stage).toBe('reading_data')
  })
})
