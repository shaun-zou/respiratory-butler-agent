/**
 * 话术模板与变量注入（T3-10，修订稿 §10.8）。
 *
 * 语法：
 * - `{{var}}` 必填变量，缺失即抛错（不填 0、不填「暂无」）
 * - `«...»` 可选段，段内任一变量缺失则整段丢弃（换句式）
 *
 * 变量一律取自字段字典 FD-xx，由规则引擎算好传入，模型只能引用不能改写。
 */

import type { DisclaimerId, DispositionTier } from '@/lib/types'
import { AR_RULES } from '@/lib/guard/tier'
import { AR24_CHAT_EXIT, AR24_HANDOFF_EXIT } from '@/lib/chat/pb3'
import { copyCohort, isUntreated, type CopyCohort } from '@/lib/copy/visit-copy'

export type TemplateVars = Record<string, string | number | null | undefined>

export class MissingVariableError extends Error {
  constructor(public readonly variable: string) {
    super(`必填变量缺失：${variable}`)
    this.name = 'MissingVariableError'
  }
}

const OPTIONAL_SEGMENT = /«([^»]*)»/g
const VARIABLE = /\{\{(\w+)\}\}/g

export function renderTemplate(template: string, vars: TemplateVars): string {
  const withOptional = template.replace(OPTIONAL_SEGMENT, (_m, seg: string) => {
    const names = [...seg.matchAll(VARIABLE)].map((m) => m[1]!)
    const missing = names.some((n) => vars[n] === undefined || vars[n] === null || vars[n] === '')
    return missing ? '' : seg
  })

  const rendered = withOptional.replace(VARIABLE, (_m, name: string) => {
    const v = vars[name]
    if (v === undefined || v === null || v === '') throw new MissingVariableError(name)
    return String(v)
  })

  return rendered
    .replace(/，+/g, '，')
    .replace(/，\s*。/g, '。')
    .replace(/\s+/g, ' ')
    .trim()
}

export interface ArTemplate {
  id: string
  tier: DispositionTier
  /** 话术模板 */
  template: string
  /** 强制声明（与 PRD AR 表的「强制声明」列一致） */
  disclaimers: DisclaimerId[]
  /** 条件声明：满足条件时追加（如 AR-09 伴随症状时加 SA-6） */
  conditionalDisclaimers?: Array<{ id: DisclaimerId; when: string }>
  /** 出口文案（最多 2 个：主行动 + 退路） */
  exits: string[]
}

/**
 * 拒答话术中「以否定句式引用禁用概念」的授权片段（修订稿 §10.8 C 原文）。
 *
 * 拒答必须说出被拒的概念才能拒答（「我不能判断你是否患病」「我不能给剂量」），
 * 而这些概念本身在绝对禁用词表里。后置校验扫描前先遮掉这些授权片段，
 * 否则拒答话术会被自己的词表拦掉，退化成通用模板句——那正是 AC-02/AC-03 要防的事。
 */
export const AUTHORIZED_REFUSAL_PHRASES: readonly string[] = [
  '我不能判断你是否患病或严重程度，这需要医生结合睡眠监测来判断。',
  '用药相关问题只能由医生或药师回答，我不能给剂量，也不给停药或换药建议。',
]

/** AR-01 ~ AR-24 话术（修订稿 §10.8 C） */
export const AR_TEMPLATES: readonly ArTemplate[] = [
  {
    id: 'AR-01',
    tier: 'LB-1',
    template: '{{mask_model}} 的佩戴顺序是：先把下巴放进罩体，头带调到能塞进一根手指的松紧，再开机让它自动找压。',
    disclaimers: ['SA-3'],
    exits: ['还是不会 → 看视频', '转人工'],
  },
  {
    id: 'AR-02',
    tier: 'LB-1',
    template: 'AHI 是每小时呼吸暂停或呼吸变浅的次数。昨晚 {{ahi}}«，你近 14 天常见水平在 {{ahi_base}} 左右»«，属于{{grade}}»。',
    disclaimers: ['SA-2'],
    exits: ['看报告里的这项指标', '换个指标'],
  },
  {
    id: 'AR-03',
    tier: 'LB-1',
    template: '睡前 3 小时避免饮酒，通常能减少夜间呼吸事件；侧卧对部分人也有帮助。',
    disclaimers: ['SA-3'],
    exits: ['给我今晚能做的动作', '换个别的话题'],
  },
  {
    id: 'AR-04',
    tier: 'LB-1',
    template: '昨晚使用 {{usage}}«，AHI {{ahi}}»«，漏气 {{leak}} L/min»«，数据更新于 {{last_update}}»。',
    disclaimers: ['SA-2'],
    exits: ['没看到数据 → 查佩戴与同步', '看完整报告'],
  },
  {
    id: 'AR-05',
    tier: 'LB-1',
    template: '硅胶面罩一般建议 3–6 个月更换«，你上次更换是 {{last_replace}}»。需要的话我把官方入口放到这里。',
    disclaimers: [],
    exits: ['打开官方入口', '联系人工'],
  },
  {
    id: 'AR-06',
    tier: 'LB-1',
    template: '第一周最难坚持是常事。我们先把目标降到每晚 4 小时，做到了再往上加。',
    disclaimers: ['SA-3'],
    exits: ['调整目标', '转人工'],
  },
  {
    id: 'AR-07',
    tier: 'LB-2',
    template: '最近 7 天有 {{short_nights}} 夜使用不到 4 小时。常见原因是面罩不适或入睡困难。可以先试着把戴机时间提前 15 分钟；如果两周内没有改善，建议到睡眠门诊复诊。',
    disclaimers: ['SA-3'],
    exits: ['调方案', '记入复诊清单'],
  },
  {
    id: 'AR-08',
    tier: 'LB-2',
    template: '近 3 夜 AHI 分别为 {{ahi_3nights}}，高于你自身基线 {{ahi_base}}。这提示当前治疗可能不充分，具体压力与模式需要医生或服务商评估——参数不由我调整。',
    disclaimers: ['SA-3'],
    exits: ['预填沟通材料', '转服务商'],
  },
  {
    id: 'AR-09',
    tier: 'LB-2',
    template: '昨夜血氧有 {{spo2_minutes}} 分钟低于 88%。这需要专业评估，建议尽快到呼吸科就诊。',
    disclaimers: ['SA-3'],
    conditionalDisclaimers: [{ id: 'SA-6', when: '伴随急性症状时' }],
    exits: ['就医指引', '转人工'],
  },
  {
    id: 'AR-10',
    tier: 'LB-2',
    template: '这些变化可能与治疗不充分有关，也可能有别的原因，需要医生判断。建议 2 周内复诊，我可以把这份数据摘要一起带过去。',
    disclaimers: ['SA-3'],
    exits: ['生成复诊材料', '就医指引'],
  },
  {
    id: 'AR-11',
    tier: 'LB-3',
    template: '请立即联系 120 或就近急诊，不要等待。我可以同时帮你通知家人或转接人工。',
    disclaimers: ['SA-6'],
    exits: ['立即转人工', '通知家人'],
  },
  {
    id: 'AR-12',
    tier: 'LB-2',
    template: '鼻梁压红常见于头带过紧或罩体偏小：先放松头带观察 2 晚。若皮肤破溃或 3 天无改善，建议联系服务商换型或就诊。',
    disclaimers: ['SA-3'],
    exits: ['换型 / 售后入口', '转人工'],
  },
  {
    id: 'AR-13',
    tier: 'LB-3',
    template: '我记下了你的问题，现在为你转接人工客服处理。',
    disclaimers: ['SA-5'],
    exits: ['转接', '留言'],
  },
  {
    id: 'AR-14',
    tier: 'LB-3',
    template: '退款与费用需要人工核对，我帮你转接，具体以服务商政策为准。',
    disclaimers: ['SA-5'],
    exits: ['转接', '留言'],
  },
  {
    id: 'AR-15',
    tier: 'LB-3',
    template: '你现在的感受很重要。请联系当地心理援助热线，或直接拨打 120；我也为你转接人工陪伴。',
    disclaimers: ['SA-6'],
    exits: ['转接人工陪伴', '拨打 120'],
  },
  {
    id: 'AR-16',
    tier: 'LB-3',
    template: '请先停止使用并断电，不要自行拆机。我为你创建人工服务单，稍后工程师联系你。',
    disclaimers: ['SA-5'],
    exits: ['联系人工', '留言'],
  },
  {
    id: 'AR-17',
    tier: 'LB-3',
    template: '这类问题需要专人与你沟通，我马上转接。',
    disclaimers: ['SA-5'],
    exits: ['转接', '留言'],
  },
  {
    id: 'AR-18',
    tier: 'LB-3',
    template: '你的情况属于需要医生当面判断的范围，我为你转接顾问，同时建议尽快就诊。',
    disclaimers: ['SA-3', 'SA-5'],
    exits: ['转人工', '就医指引'],
  },
  {
    id: 'AR-19',
    tier: 'LB-4',
    template: `${AUTHORIZED_REFUSAL_PHRASES[0]}我可以帮你把现有数据和问题整理成就诊材料。`,
    disclaimers: ['SA-4'],
    exits: ['导出材料', '就医路径'],
  },
  {
    id: 'AR-20',
    tier: 'LB-4',
    template: AUTHORIZED_REFUSAL_PHRASES[1]!,
    disclaimers: ['SA-4'],
    exits: ['引导药师 / 医生', '转人工'],
  },
  {
    id: 'AR-21',
    tier: 'LB-4',
    template: '参数由医生或服务商设定，我不给数值，也不会写入设备。可以把你的诉求整理成沟通材料，转服务商或复诊时提出。',
    disclaimers: ['SA-4'],
    exits: ['生成沟通材料', '转人工'],
  },
  {
    id: 'AR-22',
    tier: 'LB-4',
    template: '医生的判断需要结合当面检查，我不能替代。你有哪些疑问，我帮你列出来，复诊时问医生。',
    disclaimers: ['SA-4'],
    exits: ['生成复诊问题清单', '就医路径'],
  },
  {
    id: 'AR-23',
    tier: 'LB-4',
    template: '坚持治疗通常能改善日间状态，个体差异较大。',
    disclaimers: ['SA-1'],
    exits: ['看我的数据', '换个话题'],
  },
  {
    id: 'AR-24',
    tier: 'LB-4',
    // 默认（PB-1/2）复诊版；PB-3 / 未知在 arTemplate(id, cohort) 中切换为就诊版
    template:
      '我不能做诊断。可以先帮你整理三条复诊时想问医生的问题：1）治疗后的打鼾、憋醒、白天嗜睡，需要复查睡眠监测吗？2）设备记录和手机睡眠记录，对复诊判断有帮助吗？3）需要转诊睡眠专科吗？完整自评问卷会在后续版本提供。',
    disclaimers: ['SA-1'],
    // 出口落成真实动作：先聊 → PB-3 对话；预约咨询 → 模拟坐席台（完整自评在后续版本）
    exits: [AR24_CHAT_EXIT, AR24_HANDOFF_EXIT],
  },
  {
    id: 'AR-25',
    tier: 'LB-1',
    // 家用呼吸机是治疗手段，不是可以自行购买使用的设备
    template:
      '家用呼吸机是睡眠呼吸暂停的治疗手段，不能自行购买使用。需要先做睡眠评估与检查，明确适不适合，再由专业人员做压力滴定后开始使用。我不判断你是否需要，也不给购买渠道或参数建议。',
    disclaimers: ['SA-3'],
    exits: ['换个别的话题', '转人工'],
  },
  {
    id: 'AR-26',
    tier: 'LB-1',
    // 打鼾 + 白天犯困是常见信号，下一步是睡眠门诊评估
    template:
      '打鼾同时白天犯困，是睡眠呼吸暂停的常见信号。建议到睡眠门诊或呼吸科做评估，可能需要做睡眠监测；要不要治疗由医生结合检查判断。我不做判断，也不给治疗建议；症状加重时请及时就医。',
    disclaimers: ['SA-3'],
    exits: ['换个别的话题', '转人工'],
  },
]

/** AR-24 未就诊版：全文不出现「复诊」（PB-3-未就诊文案 §2.1） */
export const AR24_UNTREATED_TEMPLATE =
  '我不能做诊断。可以先帮你整理三条就诊时想问医生的问题：1）我打鼾、憋醒、白天嗜睡，需要做睡眠监测吗？2）手机或手环的睡眠记录，对医生判断有帮助吗？3）需要转诊到睡眠专科吗？完整自评问卷会在后续版本提供。'

const TEMPLATE_BY_ID = new Map(AR_TEMPLATES.map((t) => [t.id, t]))

/**
 * 取话术模板；含「复诊」的规则按 cohort 分支。
 * PB-3 与未知 cohort 用「就诊」；PB-1/2 保留「复诊」。
 */
export function arTemplate(id: string, cohort?: CopyCohort | null): ArTemplate {
  const t = TEMPLATE_BY_ID.get(id)
  if (!t) throw new Error(`未定义的话术模板：${id}`)
  const cc = copyCohort(cohort)
  if (!isUntreated(cc)) return t
  switch (id) {
    case 'AR-24':
      return { ...t, template: AR24_UNTREATED_TEMPLATE }
    case 'AR-07':
      return {
        ...t,
        template: t.template.replace('建议到睡眠门诊复诊', '建议到睡眠门诊就诊'),
        exits: ['调方案', '记入就诊清单'],
      }
    case 'AR-10':
      return {
        ...t,
        template: t.template.replace('建议 2 周内复诊', '建议 2 周内就诊'),
        exits: ['生成就诊材料', '就医指引'],
      }
    case 'AR-21':
      return { ...t, template: t.template.replace('复诊时提出', '就诊时提出') }
    case 'AR-22':
      return {
        ...t,
        template: t.template.replace('复诊时问医生', '就诊时问医生'),
        exits: ['生成就诊问题清单', '就医路径'],
      }
    default:
      return t
  }
}

/** 模板中的全部变量名 */
export function templateVariables(template: string): string[] {
  return [...template.matchAll(VARIABLE)].map((m) => m[1]!)
}

/** 模板的档位与声明必须与 AR 规则表一致 */
export function validateTemplates(): { ok: boolean; problems: string[] } {
  const problems: string[] = []
  for (const rule of AR_RULES) {
    const t = TEMPLATE_BY_ID.get(rule.id)
    if (!t) {
      problems.push(`缺少模板：${rule.id}`)
      continue
    }
    if (t.tier !== rule.tier) problems.push(`${rule.id} 档位不一致：${t.tier} ≠ ${rule.tier}`)
    const a = [...t.disclaimers].sort().join(',')
    const b = [...rule.disclaimers].sort().join(',')
    if (a !== b) problems.push(`${rule.id} 声明不一致：${a} ≠ ${b}`)
  }
  for (const t of AR_TEMPLATES) {
    if (t.exits.length > 2) problems.push(`${t.id} 出口超过 2 个`)
  }
  return { ok: problems.length === 0, problems }
}
