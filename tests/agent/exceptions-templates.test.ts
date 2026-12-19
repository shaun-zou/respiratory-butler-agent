import { describe, expect, it } from 'vitest'
import { EX_CODES, EX_DEFINITIONS, exDefinition } from '@/lib/agent/exceptions'
import {
  AR_TEMPLATES,
  MissingVariableError,
  arTemplate,
  renderTemplate,
  templateVariables,
  validateTemplates,
} from '@/lib/agent/templates'
import { ALL_EVENTS } from '@/lib/tracking/events'

describe('异常矩阵 · 28 条齐全（修订稿 §10.6）', () => {
  it('共 28 条且编号连续', () => {
    expect(EX_DEFINITIONS).toHaveLength(28)
    expect(EX_CODES).toEqual(Array.from({ length: 28 }, (_, i) => `EX-${String(i + 1).padStart(2, '0')}`))
  })

  it('每条都有判定信号、动作、恢复条件与埋点', () => {
    for (const d of EX_DEFINITIONS) {
      expect(d.signal.length).toBeGreaterThan(0)
      expect(d.action.length).toBeGreaterThan(0)
      expect(d.recovery.length).toBeGreaterThan(0)
      expect(d.name.length).toBeGreaterThan(0)
    }
  })

  it('埋点事件都已登记', () => {
    for (const d of EX_DEFINITIONS) {
      expect(ALL_EVENTS).toContain(d.trackingEvent)
    }
  })

  it('未定义异常抛错', () => {
    expect(() => exDefinition('EX-99' as never)).toThrow()
  })
})

describe('异常矩阵 · 三条原则', () => {
  it('缺失即沉默：C/D 级不出结论', () => {
    for (const code of ['EX-01', 'EX-02', 'EX-04', 'EX-05', 'EX-06', 'EX-07'] as const) {
      expect(exDefinition(code).silent).toBe(true)
    }
  })

  it('安全优先：EX-14 走本地规则，不依赖模型', () => {
    const d = exDefinition('EX-14')
    expect(d.localOnly).toBe(true)
    expect(d.userText).toContain('120')
  })

  it('不假装成功：模型类异常明说没生成好', () => {
    expect(exDefinition('EX-09').userText).toContain('没生成好')
    expect(exDefinition('EX-10').userText).toContain('没生成好')
  })

  it('数据缺失类异常不依赖模型', () => {
    for (const d of EX_DEFINITIONS) {
      if (d.silent) expect(d.localOnly).toBe(true)
    }
  })
})

describe('话术模板 · 26 条齐全', () => {
  it('AR-01 ~ AR-26 全部有模板', () => {
    expect(AR_TEMPLATES).toHaveLength(26)
    for (let i = 1; i <= 26; i++) {
      expect(arTemplate(`AR-${String(i).padStart(2, '0')}`)).toBeDefined()
    }
  })

  it('模板的档位与声明同规则表一致', () => {
    const r = validateTemplates()
    expect(r.problems).toEqual([])
    expect(r.ok).toBe(true)
  })

  it('每条出口不超过 2 个', () => {
    for (const t of AR_TEMPLATES) {
      expect(t.exits.length).toBeLessThanOrEqual(2)
      expect(t.exits.length).toBeGreaterThan(0)
    }
  })

  it('未定义模板抛错', () => {
    expect(() => arTemplate('AR-99')).toThrow()
  })

  it('AR-09 的 SA-6 是条件声明，不计入必带', () => {
    const t = arTemplate('AR-09')
    expect(t.disclaimers).toEqual(['SA-3'])
    expect(t.conditionalDisclaimers).toEqual([{ id: 'SA-6', when: '伴随急性症状时' }])
  })

  it('条件声明都写明触发条件', () => {
    for (const t of AR_TEMPLATES) {
      for (const c of t.conditionalDisclaimers ?? []) {
        expect(c.when.length).toBeGreaterThan(0)
        expect(c.id).toMatch(/^SA-\d$/)
      }
    }
  })
})

describe('变量注入 · 必填变量', () => {
  it('变量齐全时正常渲染', () => {
    const out = renderTemplate('昨晚 AHI {{ahi}}。', { ahi: 4.1 })
    expect(out).toBe('昨晚 AHI 4.1。')
  })

  it('必填变量缺失抛错，不填 0', () => {
    expect(() => renderTemplate('昨晚 AHI {{ahi}}。', {})).toThrow(MissingVariableError)
  })

  it('缺失时错误信息指明变量名', () => {
    try {
      renderTemplate('{{ahi}}', {})
    } catch (e) {
      expect((e as MissingVariableError).variable).toBe('ahi')
    }
  })

  it('空字符串等同缺失', () => {
    expect(() => renderTemplate('{{ahi}}', { ahi: '' })).toThrow(MissingVariableError)
  })

  it('数值 0 是合法值，不算缺失', () => {
    expect(renderTemplate('{{n}}', { n: 0 })).toBe('0')
  })
})

describe('变量注入 · 可选段', () => {
  const tpl = '昨晚 AHI {{ahi}}«，你近 14 天常见水平在 {{ahi_base}} 左右»«，属于{{grade}}»。'

  it('全部齐全时保留所有可选段', () => {
    const out = renderTemplate(tpl, { ahi: 4.1, ahi_base: 3.6, grade: '需关注' })
    expect(out).toContain('3.6')
    expect(out).toContain('需关注')
  })

  it('缺基线时整段丢弃，不留占位', () => {
    const out = renderTemplate(tpl, { ahi: 4.1, grade: '需关注' })
    expect(out).not.toContain('14 天')
    expect(out).not.toContain('undefined')
    expect(out).not.toContain('暂无')
    expect(out).toContain('需关注')
  })

  it('缺分档时整段丢弃', () => {
    const out = renderTemplate(tpl, { ahi: 4.1, ahi_base: 3.6 })
    expect(out).not.toContain('属于')
    expect(out).toContain('3.6')
  })

  it('只缺必填变量时仍抛错', () => {
    expect(() => renderTemplate(tpl, { ahi_base: 3.6 })).toThrow(MissingVariableError)
  })

  it('渲染后不出现多余标点', () => {
    const out = renderTemplate(tpl, { ahi: 4.1 })
    expect(out).not.toContain('，，')
    expect(out).not.toContain('，。')
  })
})

describe('模板变量清单', () => {
  it('可列出模板中的全部变量', () => {
    expect(templateVariables('{{a}} 和 {{b}}')).toEqual(['a', 'b'])
    expect(templateVariables('无变量')).toEqual([])
  })

  it('AR-02 的变量含 ahi / ahi_base / grade', () => {
    const vars = templateVariables(arTemplate('AR-02').template)
    expect(vars).toContain('ahi')
    expect(vars).toContain('ahi_base')
    expect(vars).toContain('grade')
  })
})
