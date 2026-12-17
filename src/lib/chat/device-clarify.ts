/**
 * QC-5：「设备使用」澄清候选的对题文案与二次分流。
 *
 * 澄清候选不再叫「设备使用」（易被当成使用时长/数据），改为「机器/面罩」；
 * 点击候选不再把分类词原样发送，而是返回这段二次分流引导，让用户说具体现象，
 * 再按现象进入 AA-2 / AA-1 / AR-01 / AA-4，明确禁止落到 AR-03 睡眠卫生。
 *
 * 本模块只做文案与路由，不新增医学结论，不改 guard 判定与 SA/AR 话术。
 */

/** 澄清候选文案（首选）：同时覆盖设备操作与面罩佩戴 */
export const DEVICE_CLARIFY_OPTION = '机器/面罩'
/** 澄清候选文案（备选，保留常量避免各处写死） */
export const DEVICE_CLARIFY_OPTION_BACKUP = '设备问题'

/** 二次分流引导（QC-5 §2.4）：只澄清，不给结论 */
export const DEVICE_CLARIFY_QUESTION =
  '好，设备或面罩的问题，请说具体一点：是戴不牢/漏风、憋闷/口干、机器响/报警、连不上，还是清洁/加水/换滤棉？你也可以直接描述。'

/**
 * 二次分流子选项：每条都能被现有场景/模板承接。
 * 机器响/清洁类走 AR-01（设备操作），连不上走 AA-1，用了多久走 AA-4/AR-04。
 */
export const DEVICE_CLARIFY_OPTIONS: readonly string[] = [
  '面罩漏风',
  '有点憋闷',
  '机器滴滴响',
  '蓝牙连不上',
  '用了多久',
]

export const DEVICE_CLARIFY_SLOT = 'device_symptom'

export interface DeviceClarifyTurn {
  slot: string
  question: string
  options: string[]
}

/** 生成「机器/面罩」的二次分流澄清 */
export function deviceClarifyTurn(): DeviceClarifyTurn {
  return {
    slot: DEVICE_CLARIFY_SLOT,
    question: DEVICE_CLARIFY_QUESTION,
    options: [...DEVICE_CLARIFY_OPTIONS],
  }
}

/** 是否是「机器/面罩」这个语义候选（含旧文案兜底，避免旧链接落到 AR-03） */
export function isDeviceClarifyOption(text: string): boolean {
  const t = text.trim()
  return t === DEVICE_CLARIFY_OPTION || t === DEVICE_CLARIFY_OPTION_BACKUP
}

/** 只说了一个设备名词（无现象）：先二次分流，不直接判档 */
export function isBareDeviceQuestion(text: string): boolean {
  const t = text.trim()
  return isDeviceClarifyOption(t) || t === '机器' || t === '面罩' || t === '设备'
}
