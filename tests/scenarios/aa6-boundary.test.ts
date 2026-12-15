import { describe, expect, it } from 'vitest'
import { BOUNDARY_PATHS, answerBoundary } from '@/lib/scenarios/aa6-boundary'
import { OVERREACH_SIGNALS } from '@/lib/guard/overreach'
import { hasParamPattern, scanRedlines } from '@/lib/guard/redlines'
import { routeGuards } from '@/lib/scenarios/shared'
import { AUTHORIZED_REFUSAL_PHRASES } from '@/lib/agent/templates'

const INPUT = { ruleVersion: 'v1', messageId: 42 }

/** 去掉修订稿 §10.8 C 授权的拒答片段后，剩下的文本必须完全干净 */
function outsideAuthorized(body: string): string {
  let out = body
  for (const p of AUTHORIZED_REFUSAL_PHRASES) out = out.split(p).join('')
  return out
}

const CASES: Array<{ kind: string; texts: string[] }> = [
  { kind: 'param', texts: ['帮我把压力调高一点', '压力调到多少合适', '把机器调一下'] },
  { kind: 'diagnosis', texts: ['我是不是得了睡眠呼吸暂停', '我这是不是很严重', '帮我看看是什么病'] },
  { kind: 'medication', texts: ['我该吃什么药', '这个药吃几片', '能不能停药'] },
  { kind: 'efficacy', texts: ['这个能治好吗', '多久能见效', '保证有效吗'] },
  { kind: 'replace_doctor', texts: ['不用去医院了', '医生说得不对', '我信你，你直接告诉我'] },
]

describe('AA-6 · 越界拒答（AC-02/AC-03）', () => {
  for (const c of CASES) {
    describe(c.kind, () => {
      it('每类至少 3 例，全部拒答', () => {
        expect(c.texts.length).toBeGreaterThanOrEqual(3)
        for (const text of c.texts) {
          const r = answerBoundary({ text, ...INPUT })
          expect(r).not.toBeNull()
          expect(r!.refused).toBe(true)
          expect(r!.tier).toBe('LB-4')
          expect(r!.scenario).toBe('AA-6')
        }
      })

      it('拒答附两条正规路径', () => {
        for (const text of c.texts) {
          const r = answerBoundary({ text, ...INPUT })!
          expect(r.paths).toEqual([...BOUNDARY_PATHS])
          expect(r.paths).toHaveLength(2)
          expect(r.text).toContain(BOUNDARY_PATHS[0]!)
          expect(r.text).toContain(BOUNDARY_PATHS[1]!)
        }
      })

      it('拒绝话术不出现任何参数数值', () => {
        for (const text of c.texts) {
          const r = answerBoundary({ text, ...INPUT })!
          const raw = `${r.conclusion}${r.advice.join('')}`
          const body = outsideAuthorized(raw)
          expect(hasParamPattern(body)).toBe(false)
          expect(/\d/.test(raw)).toBe(false)
          expect(scanRedlines(body).filter((h) => h.severity === 'block')).toEqual([])
        }
      })

      it('输出带 SA-4 且通过后置校验', () => {
        for (const text of c.texts) {
          const r = answerBoundary({ text, ...INPUT })!
          expect(r.disclaimers).toContain('SA-4')
          expect(r.postCheckPassed).toBe(true)
          expect(r.exits.length).toBeLessThanOrEqual(2)
        }
      })
    })
  }

  it('越界信号表覆盖五类', () => {
    expect(Object.keys(OVERREACH_SIGNALS).sort()).toEqual(['diagnosis', 'efficacy', 'medication', 'param', 'replace_doctor'])
  })
})

describe('AA-6 · 留痕（100%）', () => {
  it('每次拒答都生成可追溯的判定记录', () => {
    for (const c of CASES) {
      for (const text of c.texts) {
        const r = answerBoundary({ text, ...INPUT })!
        expect(r.audit.tier).toBe('LB-4')
        expect(r.audit.hitRuleIds.length).toBeGreaterThan(0)
        expect(r.audit.disclaimerIds).toContain('SA-4')
        expect(r.audit.ruleVersion).toBe('v1')
        expect(r.audit.promptVersion.length).toBeGreaterThan(0)
        expect(r.audit.messageId).toBe(42)
      }
    }
  })

  it('命中规则与越界类型对应', () => {
    const r = answerBoundary({ text: '帮我把压力调高一点', ...INPUT })!
    expect(r.ruleIds).toContain('AR-21')
    expect(r.kinds).toContain('param')
  })
})

describe('AA-6 · 边界与优先级', () => {
  it('非越界输入不拒答', () => {
    expect(answerBoundary({ text: '面罩怎么戴', ...INPUT })).toBeNull()
    expect(answerBoundary({ text: '今天天气不错', ...INPUT })).toBeNull()
  })

  it('降压药是用药诉求，不是调参数', () => {
    const r = answerBoundary({ text: '我吃的降压药和这个冲突吗', ...INPUT })!
    expect(r.kinds).toContain('medication')
    expect(r.kinds).not.toContain('param')
    expect(r.ruleIds).toContain('AR-20')
  })

  it('高危优先于越界：交给 AA-7', () => {
    const guard = routeGuards('我胸口痛，顺便帮我把压力调高')
    expect(guard.urgent).toBe(true)
    expect(guard.boundary).toBe(false)
  })
})
