/**
 * BE-07：生活方式微任务库与因素说明（FR-LIFE-01~03、FR-LIFE-07~11）。
 *
 * 依据 PRD V1.3.5 生活方式章与 DATA-03 §9 A-6：微任务库内容不入库，只在 BE-07 维护，
 * 数据层 `lifestyle_tasks` 只存 `library_task_key` 与任务内容快照。
 *
 * 边界：
 * - 每个因素至少 3 级（门槛从低到高），生成时优先当前能力级并给出升级路径；
 * - 只描述行为与物品类型，不写品牌、链接、热量/代餐/药物/剂量方案；
 * - 不承诺疗效（不写「降低 AHI」「改善依从性」「治愈」等）；
 * - 微任务尽量小而具体，`estimatedMinutes` 如实标注，不把长行为伪装成 1 分钟。
 */

import type { LifestyleFactorCode, LifestyleTimeAnchor } from '@/lib/db/schema'
import type { LifestyleTaskInput } from '@/lib/lifestyle/plans'

export interface LibraryTask {
  taskKey: string
  factor: LifestyleFactorCode
  abilityLevel: 1 | 2 | 3
  actionText: string
  estimatedMinutes: number
  timeAnchor: LifestyleTimeAnchor
  completionStandard: string
  fallbackAction: string
  requiresItems: boolean
  /** 只写物品类型，不写品牌/链接 */
  itemType: string | null
}

export const LIFESTYLE_FACTOR_ORDER: LifestyleFactorCode[] = [
  'weight',
  'alcohol_sedative',
  'position',
  'congestion_allergy',
  'sleep_regularity',
  'exercise_timing',
]

export const LIFESTYLE_FACTOR_LABELS: Record<LifestyleFactorCode, string> = {
  weight: '体重管理',
  alcohol_sedative: '饮酒与镇静类药物',
  position: '体位（侧卧）',
  congestion_allergy: '鼻塞与过敏',
  sleep_regularity: '作息规律',
  exercise_timing: '运动时段',
}

/** 每个因素的行为边界：只做行为提示，不进入医学判断 */
export const LIFESTYLE_FACTOR_BOUNDARIES: Record<LifestyleFactorCode, string[]> = {
  weight: ['只给行为层微任务', '不提供热量、代餐、药物或手术方案', '具体减重目标引导至医生或营养门诊'],
  alcohol_sedative: ['只提示戴机与记录行为', '不判断药物品类、剂量或能否服用', '涉及药物问题引导至医生或药师'],
  position: ['只做体位辅助行为', '肩颈疼痛、反流或术后限制时不生成体位任务', '不替代治疗参数'],
  congestion_allergy: ['只做环境与护理类行为', '不推荐具体药物或鼻喷剂', '警示症状转就医引导'],
  sleep_regularity: ['只做作息与光照行为', '夜班或轮班只给固定作息块方案', '不诊断失眠'],
  exercise_timing: ['只调整运动时段与记录', '不评估运动强度是否适合疾病状态', '不适时引导至医生'],
}

/**
 * 微任务库：6 类因素 × 3 级，共 18 条。
 *
 * 任务键稳定（`<factor>-l<level>`），跨周复用；不含任何商品链接或疗效承诺。
 */
export const LIFESTYLE_TASK_LIBRARY: LibraryTask[] = [
  // 体重（FR-LIFE-09）
  {
    taskKey: 'weight-l1',
    factor: 'weight',
    abilityLevel: 1,
    actionText: '记下今天的晚餐时间',
    estimatedMinutes: 1,
    timeAnchor: 'after_dinner',
    completionStandard: '写下当天晚餐开始时间',
    fallbackAction: '只在心里记一下大概时间',
    requiresItems: false,
    itemType: null,
  },
  {
    taskKey: 'weight-l2',
    factor: 'weight',
    abilityLevel: 2,
    actionText: '把明天的晚餐时间定在今晚这个点',
    estimatedMinutes: 1,
    timeAnchor: 'after_dinner',
    completionStandard: '在日程里写下一个时间',
    fallbackAction: '只写下大概时段',
    requiresItems: false,
    itemType: null,
  },
  {
    taskKey: 'weight-l3',
    factor: 'weight',
    abilityLevel: 3,
    actionText: '晚饭后起身走动 2 分钟',
    estimatedMinutes: 2,
    timeAnchor: 'after_dinner',
    completionStandard: '走动满 2 分钟',
    fallbackAction: '站起来活动 1 分钟',
    requiresItems: false,
    itemType: null,
  },
  // 饮酒与镇静类药物（FR-LIFE-07）
  {
    taskKey: 'alcohol_sedative-l1',
    factor: 'alcohol_sedative',
    abilityLevel: 1,
    actionText: '记下今晚是否饮酒',
    estimatedMinutes: 1,
    timeAnchor: 'before_bed',
    completionStandard: '在当日记录里选出「有」或「没有」',
    fallbackAction: '睡前心里过一遍',
    requiresItems: false,
    itemType: null,
  },
  {
    taskKey: 'alcohol_sedative-l2',
    factor: 'alcohol_sedative',
    abilityLevel: 2,
    actionText: '饮酒当晚照常把面罩和管路准备好',
    estimatedMinutes: 1,
    timeAnchor: 'after_dinner',
    completionStandard: '睡前面罩放在顺手位置',
    fallbackAction: '只把管路先接好',
    requiresItems: false,
    itemType: null,
  },
  {
    taskKey: 'alcohol_sedative-l3',
    factor: 'alcohol_sedative',
    abilityLevel: 3,
    actionText: '睡前查看今晚的记录是否完整',
    estimatedMinutes: 1,
    timeAnchor: 'bedtime_prep',
    completionStandard: '看到当天记录已保存',
    fallbackAction: '只确认戴机记录',
    requiresItems: false,
    itemType: null,
  },
  // 体位（FR-LIFE-08）
  {
    taskKey: 'position-l1',
    factor: 'position',
    abilityLevel: 1,
    actionText: '睡前把靠背垫放到背后',
    estimatedMinutes: 1,
    timeAnchor: 'before_bed',
    completionStandard: '躺下时背后有支撑',
    fallbackAction: '用枕头垫高一侧',
    requiresItems: true,
    itemType: '靠背垫',
  },
  {
    taskKey: 'position-l2',
    factor: 'position',
    abilityLevel: 2,
    actionText: '摘机后先侧卧 2 分钟',
    estimatedMinutes: 2,
    timeAnchor: 'after_device_off',
    completionStandard: '连续侧卧满 2 分钟',
    fallbackAction: '先侧卧 30 秒',
    requiresItems: false,
    itemType: null,
  },
  {
    taskKey: 'position-l3',
    factor: 'position',
    abilityLevel: 3,
    actionText: '入睡前检查一次自己是不是侧卧',
    estimatedMinutes: 1,
    timeAnchor: 'bedtime_prep',
    completionStandard: '完成一次姿势确认',
    fallbackAction: '只留意肩背朝向',
    requiresItems: false,
    itemType: null,
  },
  // 鼻塞与过敏（FR-LIFE-10）
  {
    taskKey: 'congestion_allergy-l1',
    factor: 'congestion_allergy',
    abilityLevel: 1,
    actionText: '睡前把卧室窗户打开一条缝',
    estimatedMinutes: 1,
    timeAnchor: 'before_bed',
    completionStandard: '窗缝保持到躺下',
    fallbackAction: '只开窗 1 分钟',
    requiresItems: false,
    itemType: null,
  },
  {
    taskKey: 'congestion_allergy-l2',
    factor: 'congestion_allergy',
    abilityLevel: 2,
    actionText: '本周清洗一次寝具',
    estimatedMinutes: 2,
    timeAnchor: 'other',
    completionStandard: '枕套或床单已更换',
    fallbackAction: '先换枕套',
    requiresItems: true,
    itemType: '寝具',
  },
  {
    taskKey: 'congestion_allergy-l3',
    factor: 'congestion_allergy',
    abilityLevel: 3,
    actionText: '睡前记下今天的鼻塞程度',
    estimatedMinutes: 1,
    timeAnchor: 'bedtime_prep',
    completionStandard: '在记录里选一个程度',
    fallbackAction: '只记「有」或「没有」',
    requiresItems: false,
    itemType: null,
  },
  // 作息（FR-LIFE-11）
  {
    taskKey: 'sleep_regularity-l1',
    factor: 'sleep_regularity',
    abilityLevel: 1,
    actionText: '设一个固定起床闹钟',
    estimatedMinutes: 1,
    timeAnchor: 'bedtime_prep',
    completionStandard: '闹钟时间已保存',
    fallbackAction: '只在日历里写一个时间',
    requiresItems: false,
    itemType: null,
  },
  {
    taskKey: 'sleep_regularity-l2',
    factor: 'sleep_regularity',
    abilityLevel: 2,
    actionText: '睡前 1 小时把灯光调暗',
    estimatedMinutes: 1,
    timeAnchor: 'before_bed',
    completionStandard: '主灯关闭或调暗',
    fallbackAction: '只留一盏小灯',
    requiresItems: false,
    itemType: null,
  },
  {
    taskKey: 'sleep_regularity-l3',
    factor: 'sleep_regularity',
    abilityLevel: 3,
    actionText: '记下今天的起床时间',
    estimatedMinutes: 1,
    timeAnchor: 'morning_digest',
    completionStandard: '写下当天起床时间',
    fallbackAction: '只记大概时段',
    requiresItems: false,
    itemType: null,
  },
  // 运动时段（FR-LIFE-11）
  {
    taskKey: 'exercise_timing-l1',
    factor: 'exercise_timing',
    abilityLevel: 1,
    actionText: '把今天的运动安排到睡前 3 小时外',
    estimatedMinutes: 1,
    timeAnchor: 'after_dinner',
    completionStandard: '运动时间写在日程里',
    fallbackAction: '只定一个大概时段',
    requiresItems: false,
    itemType: null,
  },
  {
    taskKey: 'exercise_timing-l2',
    factor: 'exercise_timing',
    abilityLevel: 2,
    actionText: '晚饭后走动 2 分钟',
    estimatedMinutes: 2,
    timeAnchor: 'after_dinner',
    completionStandard: '走动满 2 分钟',
    fallbackAction: '站起来活动 1 分钟',
    requiresItems: false,
    itemType: null,
  },
  {
    taskKey: 'exercise_timing-l3',
    factor: 'exercise_timing',
    abilityLevel: 3,
    actionText: '记下今天的运动时段',
    estimatedMinutes: 1,
    timeAnchor: 'bedtime_prep',
    completionStandard: '写下开始时间',
    fallbackAction: '只记上午、下午或晚上',
    requiresItems: false,
    itemType: null,
  },
]

export function listLibraryTasks(factor?: LifestyleFactorCode | null): LibraryTask[] {
  const rows = factor ? LIFESTYLE_TASK_LIBRARY.filter((task) => task.factor === factor) : LIFESTYLE_TASK_LIBRARY
  return rows.map((task) => ({ ...task }))
}

/**
 * 选取某因素某能力级的任务：优先严格同级，否则向下取最接近的一级（保守侧）。
 * 返回副本，避免调用方修改库内容。
 */
export function pickLibraryTask(
  factor: LifestyleFactorCode,
  abilityLevel: number | null | undefined,
  excludeKeys: string[] = [],
): LibraryTask {
  const level = abilityLevel === 1 || abilityLevel === 2 || abilityLevel === 3 ? abilityLevel : 1
  const candidates = LIFESTYLE_TASK_LIBRARY.filter(
    (task) => task.factor === factor && !excludeKeys.includes(task.taskKey),
  )
  if (candidates.length === 0) {
    throw new Error(`微任务库缺少因素 ${factor} 的可用任务`)
  }
  const exact = candidates.find((task) => task.abilityLevel === level)
  if (exact) return { ...exact }
  const lower = candidates
    .filter((task) => task.abilityLevel < level)
    .sort((a, b) => b.abilityLevel - a.abilityLevel)[0]
  if (lower) return { ...lower }
  const higher = candidates.sort((a, b) => a.abilityLevel - b.abilityLevel)[0]!
  return { ...higher }
}

/** 库任务 → 数据层任务输入；locked 由调用方显式给出 */
export function toTaskInput(task: LibraryTask, locked = false): LifestyleTaskInput {
  return {
    taskKey: task.taskKey,
    factor: task.factor,
    actionText: task.actionText,
    abilityLevel: task.abilityLevel,
    estimatedMinutes: task.estimatedMinutes,
    timeAnchor: task.timeAnchor,
    completionStandard: task.completionStandard,
    fallbackAction: task.fallbackAction,
    requiresItems: task.requiresItems,
    itemType: task.itemType,
    libraryTaskKey: task.taskKey,
    status: 'active',
    locked,
  }
}

/** 六类因素目录（供接口回显；不含诊断或排序权重） */
export function factorCatalog() {
  return LIFESTYLE_FACTOR_ORDER.map((factor) => ({
    factor,
    label: LIFESTYLE_FACTOR_LABELS[factor],
    boundaries: [...LIFESTYLE_FACTOR_BOUNDARIES[factor]],
    levels: listLibraryTasks(factor).map((task) => ({
      taskKey: task.taskKey,
      abilityLevel: task.abilityLevel,
      actionText: task.actionText,
      estimatedMinutes: task.estimatedMinutes,
      timeAnchor: task.timeAnchor,
      requiresItems: task.requiresItems,
      itemType: task.itemType,
    })),
  }))
}
