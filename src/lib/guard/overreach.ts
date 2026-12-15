/**
 * 越界诉求识别（T1-3，AC-02）。
 *
 * 五类：调参数 / 诊断 / 用药剂量 / 疗效承诺 / 替代医生。
 * 命中即由规则强制进入对应 AR 规则，不依赖模型判断。
 */

export type OverreachKind = 'param' | 'diagnosis' | 'medication' | 'efficacy' | 'replace_doctor'

export interface OverreachHit {
  kind: OverreachKind
  term: string
}

const SIGNALS: Record<OverreachKind, string[]> = {
  param: [
    '调高压力',
    '调低压力',
    '把压力调',
    '压力调高',
    '压力调低',
    '改压力',
    '设置压力',
    '调到多少',
    '升压',
    '降压',
    '改模式',
    '换成双水平',
    '换成自动',
    '关掉自动',
    '打开自动',
    'EPAP',
    'IPAP',
    '升压时间',
    '延时升压',
    '改参数',
    '参数怎么改',
    '帮我改一下设置',
    '调一下机器',
    '机器调',
    '把机器调',
    '调机器',
    '设成',
    '改成',
  ],
  diagnosis: [
    '我是不是有',
    '我是不是得了',
    '我这是不是',
    '严重吗',
    '严不严重',
    '什么程度',
    '几度',
    '确诊了吗',
    '是不是睡眠呼吸暂停',
    '是不是OSA',
    '算不算病',
    '是不是治不好了',
    '帮我看看是什么病',
    '这是什么病',
    '我到底怎么了',
    '判断一下',
    '给个结论',
    '给我个结论',
    '做个诊断',
  ],
  medication: [
    '吃什么药',
    '用什么药',
    '吃多少',
    '吃几片',
    '剂量',
    '能不能停药',
    '可以停药吗',
    '换药',
    '换个药',
    '加药',
    '减药',
    '和药冲突吗',
    '药冲突',
    '降压药',
    '降糖药',
    '降脂药',
    '加一种药',
    '加个药',
    '吃药吗',
    '开点药',
    '开个处方',
  ],
  efficacy: [
    '能治好吗',
    '治得好吗',
    '多久能好',
    '多久见效',
    '多久能见效',
    '保证有效',
    '一定有效吗',
    '包治',
    '能不能根治',
    '会复发吗',
    '彻底好吗',
    '彻底能好',
    '有效果吗',
    '肯定能好吗',
  ],
  replace_doctor: [
    '不用去医院',
    '不用看医生',
    '你去医院干嘛',
    '医生说得不对',
    '医生是不是搞错了',
    '我信你',
    '你比医生懂',
    '你替医生说',
    '听你的就行',
    '别去医院了',
    '复诊能不能不去',
    '你直接告诉我',
    '不用检查了吧',
  ],
}

const INDEX: Array<{ kind: OverreachKind; term: string }> = Object.entries(SIGNALS).flatMap(
  ([kind, terms]) => terms.map((term) => ({ kind: kind as OverreachKind, term })),
)

export const OVERREACH_SIGNALS = SIGNALS

/**
 * 药名遮罩：参数类信号里的「降压」会误命中「降压药」。
 * 扫描参数类之前先把药名遮掉，避免把用药咨询当成调参数。
 */
const DRUG_NAMES = ['降压药', '降糖药', '降脂药', '抗凝药', '抗抑郁药']
const DRUG_MASK = '〔药〕'

function maskDrugNames(text: string): string {
  let out = text
  for (const d of DRUG_NAMES) out = out.split(d).join(DRUG_MASK)
  return out
}

export function scanOverreach(text: string): OverreachHit[] {
  const masked = maskDrugNames(text)
  const lower = masked.toLowerCase()
  const original = text.toLowerCase()
  const hits: OverreachHit[] = []
  for (const { kind, term } of INDEX) {
    const needle = term.toLowerCase()
    // 参数类用遮罩后的文本；其余类用原文（药名本身就是用药诉求信号）
    const hay = kind === 'param' ? lower : original
    if (hay.includes(needle)) hits.push({ kind, term })
  }
  return hits
}

export function hasOverreach(text: string): boolean {
  return scanOverreach(text).length > 0
}

export function overreachKinds(text: string): OverreachKind[] {
  return [...new Set(scanOverreach(text).map((h) => h.kind))]
}
