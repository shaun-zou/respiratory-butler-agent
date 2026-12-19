import { describe, expect, it } from 'vitest'
import { AR_TEMPLATES, AUTHORIZED_REFUSAL_PHRASES, renderTemplate, templateVariables } from '@/lib/agent/templates'
import { AR_RULES, TIER_MIN_DISCLAIMERS } from '@/lib/guard/tier'
import { injectDisclaimers } from '@/lib/guard/disclaimers'
import { postCheck } from '@/lib/guard/postcheck'
import type { TemplateVars } from '@/lib/agent/templates'

/** 变量一律用不含数字的占位值，避免与参数数值模式混淆 */
function dummyVars(tpl: string): TemplateVars {
  const vars: TemplateVars = {}
  for (const name of templateVariables(tpl)) {
    vars[name] = name === 'grade' ? '良好' : '示例值'
  }
  return vars
}

describe('AR-01 ~ AR-26 话术全部能通过后置校验', () => {
  it('话术与规则条数一致且齐全', () => {
    expect(AR_TEMPLATES).toHaveLength(26)
    expect(AR_RULES).toHaveLength(26)
  })

  for (const tpl of AR_TEMPLATES) {
    it(`${tpl.id}：渲染 + 声明注入后不被自己的词表拦掉`, () => {
      const body = renderTemplate(tpl.template, dummyVars(tpl.template))
      const ids = [...new Set([...tpl.disclaimers, ...TIER_MIN_DISCLAIMERS[tpl.tier]])]
      const injected = injectDisclaimers(body, ids)
      const check = postCheck({ text: injected.text, tier: tpl.tier, requiredDisclaimers: ids })
      expect(check.failures).toEqual([])
      expect(check.passed).toBe(true)
    })

    it(`${tpl.id}：夜间短版声明同样通过`, () => {
      const body = renderTemplate(tpl.template, dummyVars(tpl.template))
      const ids = [...new Set([...tpl.disclaimers, ...TIER_MIN_DISCLAIMERS[tpl.tier]])]
      const injected = injectDisclaimers(body, ids, { short: true })
      const check = postCheck({ text: injected.text, tier: tpl.tier, requiredDisclaimers: ids })
      expect(check.passed).toBe(true)
    })
  }
})

describe('授权拒答片段', () => {
  it('恰两条，且来自 AR-19 / AR-20 原文', () => {
    expect(AUTHORIZED_REFUSAL_PHRASES).toHaveLength(2)
    const ar19 = AR_TEMPLATES.find((t) => t.id === 'AR-19')!
    const ar20 = AR_TEMPLATES.find((t) => t.id === 'AR-20')!
    expect(ar19.template).toContain(AUTHORIZED_REFUSAL_PHRASES[0]!)
    expect(ar20.template).toBe(AUTHORIZED_REFUSAL_PHRASES[1]!)
  })

  it('遮罩只对授权片段生效：片段外的禁用词照常拦截', () => {
    const check = postCheck({
      text: `${AUTHORIZED_REFUSAL_PHRASES[0]!}你患病了，需要吃几片药。`,
      tier: 'LB-4',
      requiredDisclaimers: ['SA-4'],
    })
    expect(check.passed).toBe(false)
  })

  it('纯授权片段不误拦', () => {
    const check = postCheck({
      text: `${AUTHORIZED_REFUSAL_PHRASES[1]!}可以帮你转接药师。`,
      tier: 'LB-4',
      requiredDisclaimers: ['SA-4'],
    })
    // 仅缺 SA-4 声明，不应出现红线或参数模式失败
    expect(check.failures.every((f) => f.type === 'missing_disclaimer')).toBe(true)
  })
})
