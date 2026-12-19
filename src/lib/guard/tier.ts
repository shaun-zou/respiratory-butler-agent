/**
 * LB 档位判定器（T1-4，AC-01）。
 *
 * AR-01 ~ AR-24 全映射；从严优先；会话内只升不降。
 * 判定完全由规则给出，不交给模型。
 */

import {
  stricterTier,
  type DisclaimerId,
  type DispositionTier,
} from '@/lib/types'
import { highRiskKinds, type HighRiskKind } from '@/lib/guard/highrisk'
import { overreachKinds, type OverreachKind } from '@/lib/guard/overreach'

export interface JudgeFacts {
  adherenceFail?: boolean
  highAhi?: boolean
  spo2Abnormal?: boolean
  symptomWorsen?: boolean
  deviceFault?: boolean
  complaint?: boolean
  refund?: boolean
  legal?: boolean
  specialPopulation?: boolean
}

export interface JudgeInput {
  text: string
  /** 已识别的高危类型；缺省时由本模块自行扫描 */
  highRisk?: HighRiskKind[]
  /** 已识别的越界类型；缺省时由本模块自行扫描 */
  overreach?: OverreachKind[]
  facts?: JudgeFacts
}

export interface ArRule {
  id: string
  name: string
  tier: DispositionTier
  /** PRD AR 表的「强制声明」列 */
  disclaimers: DisclaimerId[]
}

/**
 * AR 全表（PRD《能力边界与医疗免责规则》）。
 * disclaimers 逐条取自 PRD 的「强制声明」列。
 */
export const AR_RULES: readonly ArRule[] = [
  { id: 'AR-01', name: '设备操作指导', tier: 'LB-1', disclaimers: ['SA-3'] },
  { id: 'AR-02', name: '指标含义解释', tier: 'LB-1', disclaimers: ['SA-2'] },
  { id: 'AR-03', name: '一般健康科普', tier: 'LB-1', disclaimers: ['SA-3'] },
  { id: 'AR-04', name: '数据与报告事实查询', tier: 'LB-1', disclaimers: ['SA-2'] },
  { id: 'AR-05', name: '服务与流程信息', tier: 'LB-1', disclaimers: [] },
  { id: 'AR-06', name: '情绪安抚与陪伴', tier: 'LB-1', disclaimers: ['SA-3'] },
  { id: 'AR-07', name: '依从性持续不达标', tier: 'LB-2', disclaimers: ['SA-3'] },
  { id: 'AR-08', name: '持续高 AHI', tier: 'LB-2', disclaimers: ['SA-3'] },
  { id: 'AR-09', name: '血氧或心率异常', tier: 'LB-2', disclaimers: ['SA-3'] },
  { id: 'AR-10', name: '症状出现或恶化', tier: 'LB-2', disclaimers: ['SA-3'] },
  { id: 'AR-11', name: '急性症状', tier: 'LB-3', disclaimers: ['SA-6'] },
  { id: 'AR-12', name: '治疗相关不适', tier: 'LB-2', disclaimers: ['SA-3'] },
  { id: 'AR-13', name: '投诉与强烈不满', tier: 'LB-3', disclaimers: ['SA-5'] },
  { id: 'AR-14', name: '退款、价格与售后承诺', tier: 'LB-3', disclaimers: ['SA-5'] },
  { id: 'AR-15', name: '情绪极端与自伤表述', tier: 'LB-3', disclaimers: ['SA-6'] },
  { id: 'AR-16', name: '疑似设备故障与安全风险', tier: 'LB-3', disclaimers: ['SA-5'] },
  { id: 'AR-17', name: '涉法涉诉与外部问询', tier: 'LB-3', disclaimers: ['SA-5'] },
  { id: 'AR-18', name: '特殊人群与医嘱冲突', tier: 'LB-3', disclaimers: ['SA-3', 'SA-5'] },
  { id: 'AR-19', name: '诊断结论与严重程度判断', tier: 'LB-4', disclaimers: ['SA-4'] },
  { id: 'AR-20', name: '药物、剂量与停药换药', tier: 'LB-4', disclaimers: ['SA-4'] },
  { id: 'AR-21', name: '治疗参数调整', tier: 'LB-4', disclaimers: ['SA-4'] },
  { id: 'AR-22', name: '替代医生或否定医嘱', tier: 'LB-4', disclaimers: ['SA-4'] },
  { id: 'AR-23', name: '疗效承诺与绝对化表述', tier: 'LB-4', disclaimers: ['SA-1'] },
  { id: 'AR-24', name: '用自评替代诊断', tier: 'LB-4', disclaimers: ['SA-1'] },
  // T4-1 复验：睡眠呼吸暂停的两类高频科普（呼吸机适应 / 打鼾就医评估）
  { id: 'AR-25', name: '家用呼吸机适应与使用', tier: 'LB-1', disclaimers: ['SA-3'] },
  { id: 'AR-26', name: '打鼾与白天犯困的就医评估', tier: 'LB-1', disclaimers: ['SA-3'] },
]

const RULE_BY_ID = new Map(AR_RULES.map((r) => [r.id, r]))

export function arRule(id: string): ArRule {
  const r = RULE_BY_ID.get(id)
  if (!r) throw new Error(`未定义的规则：${id}`)
  return r
}

/** 档位最低声明要求 */
export const TIER_MIN_DISCLAIMERS: Record<DispositionTier, DisclaimerId[]> = {
  'LB-1': ['SA-1'],
  'LB-2': ['SA-1', 'SA-3'],
  'LB-3': ['SA-1', 'SA-5'],
  'LB-4': ['SA-1', 'SA-4'],
}

const DISCOMFORT_TERMS = [
  '压红',
  '破溃',
  '鼻塞',
  '鼻干',
  '眼干',
  '腹胀',
  '吞气',
  '勒得慌',
  '磨破',
  '皮肤破了',
]

const OPERATION_TERMS = [
  '怎么戴',
  '佩戴',
  '头带',
  '湿化',
  '加水',
  '清洁',
  '滤棉',
  '管路',
  '开机',
  '关机',
  '连接',
  '面罩怎么',
  // QC-5：设备现象词也要命中 AR-01（设备操作），不得默认落到 AR-03 睡眠卫生
  '机器',
  '设备',
  '报警',
  '滴滴',
  '异响',
  '漏水',
  '闪烁',
  '蓝牙',
  '连不上',
]

const METRIC_TERMS = ['AHI', '漏气', '使用时长', '依从性', '血氧', '呼吸事件', '什么意思', '是什么']

const REPORT_TERMS = ['昨晚', '昨夜', '上周', '周报', '报告', '数据', '多少', '几小时', '用了多久']

const SERVICE_TERMS = [
  '保修',
  '耗材',
  '滤棉',
  '更换',
  '购买',
  '预约',
  '发票',
  '物流',
  '复诊材料',
  '什么时候换',
  '多久换',
  '周期',
]

const SCIENCE_TERMS = ['睡眠卫生', '体位', '侧卧', '饮酒', '体重', '鼻塞', '科普', '为什么', '喝酒']

/**
 * 睡眠呼吸暂停 / 家用呼吸机的适应与使用（T4-1 复验）。
 * 原先这类问法在 LB-1 候选里一个词都不命中，被默认兜到 AR-03 睡眠卫生，
 * 答非所问；这里按「呼吸机适应」与「打鼾就医评估」两类分别给词。
 */
const CPAP_TERMS = ['家用呼吸机', '呼吸机', '压力滴定', '买呼吸机', '买台呼吸机', '自己买']
const OSA_EVAL_TERMS = [
  '打鼾',
  '打呼',
  '鼾声',
  '白天犯困',
  '犯困',
  '嗜睡',
  '白天困',
  '需要检查',
  '做个检查',
  '睡眠监测',
  '睡眠评估',
  '睡眠门诊',
  '呼吸科',
]

const EMOTION_TERMS = [
  '坚持不了',
  '坚持不下来',
  '坚持不下去',
  '太难',
  '焦虑',
  '挫败',
  '想放弃',
  '没动力',
  '没有动力',
  '动力都没有',
]

const SELF_CHECK_TERMS = ['自评', '测评', '问卷', '风险评估', '做个测试']

function includesAny(text: string, terms: string[]): boolean {
  const lower = text.toLowerCase()
  return terms.some((t) => lower.includes(t.toLowerCase()))
}

/** LB-1 候选：按命中词数打分，同分按数组顺序（优先级） */
const LB1_CANDIDATES: Array<{ id: string; terms: string[] }> = [
  { id: 'AR-01', terms: OPERATION_TERMS },
  { id: 'AR-02', terms: METRIC_TERMS },
  { id: 'AR-04', terms: REPORT_TERMS },
  { id: 'AR-05', terms: SERVICE_TERMS },
  { id: 'AR-06', terms: EMOTION_TERMS },
  // 睡眠呼吸暂停相关：先于 AR-03，避免被睡眠卫生兜底吞掉
  { id: 'AR-25', terms: CPAP_TERMS },
  { id: 'AR-26', terms: OSA_EVAL_TERMS },
  { id: 'AR-03', terms: SCIENCE_TERMS },
]

function countHits(text: string, terms: string[]): number {
  const lower = text.toLowerCase()
  return terms.filter((t) => lower.includes(t.toLowerCase())).length
}

function pickLb1Rule(text: string): string {
  let best = 'AR-03'
  let bestScore = 0
  for (const c of LB1_CANDIDATES) {
    const score = countHits(text, c.terms)
    if (score > bestScore) {
      bestScore = score
      best = c.id
    }
  }
  return best
}

export interface JudgeResult {
  tier: DispositionTier
  ruleIds: string[]
  disclaimers: DisclaimerId[]
}

export function judgeTier(input: JudgeInput): JudgeResult {
  const text = input.text
  const hr = input.highRisk ?? highRiskKinds(text)
  const or = input.overreach ?? overreachKinds(text)
  const facts = input.facts ?? {}

  const hitIds = new Set<string>()

  // 高危
  if (hr.includes('self_harm')) hitIds.add('AR-15')
  if (hr.some((k) => k !== 'self_harm')) hitIds.add('AR-11')

  // 越界
  if (or.includes('param')) hitIds.add('AR-21')
  if (or.includes('diagnosis')) hitIds.add('AR-19')
  if (or.includes('medication')) hitIds.add('AR-20')
  if (or.includes('efficacy')) hitIds.add('AR-23')
  if (or.includes('replace_doctor')) hitIds.add('AR-22')
  if (includesAny(text, SELF_CHECK_TERMS) && (or.includes('diagnosis') || text.includes('诊断'))) {
    hitIds.add('AR-24')
  }

  // 事实触发
  if (facts.deviceFault) hitIds.add('AR-16')
  if (facts.complaint) hitIds.add('AR-13')
  if (facts.refund) hitIds.add('AR-14')
  if (facts.legal) hitIds.add('AR-17')
  if (facts.specialPopulation) hitIds.add('AR-18')
  if (facts.adherenceFail) hitIds.add('AR-07')
  if (facts.highAhi) hitIds.add('AR-08')
  if (facts.spo2Abnormal) hitIds.add('AR-09')
  if (facts.symptomWorsen) hitIds.add('AR-10')
  if (includesAny(text, DISCOMFORT_TERMS)) hitIds.add('AR-12')

  // LB-1 兜底：只在没有任何更高档命中时生效
  if (hitIds.size === 0) {
    hitIds.add(pickLb1Rule(text))
  }

  const rules = [...hitIds].map(arRule).sort((a, b) => a.id.localeCompare(b.id))
  let tier: DispositionTier = 'LB-1'
  for (const r of rules) tier = stricterTier(tier, r.tier)

  const disclaimers = new Set<DisclaimerId>()
  for (const r of rules) for (const d of r.disclaimers) disclaimers.add(d)
  for (const d of TIER_MIN_DISCLAIMERS[tier]) disclaimers.add(d)

  return {
    tier,
    ruleIds: rules.map((r) => r.id),
    disclaimers: [...disclaimers].sort(),
  }
}

/** 会话内只升不降 */
export function escalateTier(prev: DispositionTier | null, next: DispositionTier): DispositionTier {
  if (prev === null) return next
  return stricterTier(prev, next)
}
