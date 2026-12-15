/**
 * PG-10 使用当下纠错（FR-PREP-11，AA-2/AA-3）。
 *
 * 页面只消费本模块的确定性映射：一个设备事件 → 一条即时纠正 + 一组自查项 + 两个出口。
 * 文案只讲「现在能做的动作」，不含治疗参数数值、不做判断、不追责。
 * 事件流为「示例数据，待审核」，Phase 1 不接实时波形。
 */

export type LiveEventKind = 'leak_spike' | 'mask_off' | 'dry_mouth' | 'mask_pressure'

export interface LiveEvent {
  id: string
  /** 展示用时间，例如「23:42」 */
  at: string
  kind: LiveEventKind
  label: string
  /** 是否已确认（示例事件流里模拟运维标记） */
  confirmed: boolean
}

export interface UsingCorrection {
  kind: LiveEventKind
  /** 即时纠正：一句话，≤3 句总量由 actions/checklist 控制 */
  headline: string
  /** 主行动：今晚立刻能做的一步 */
  action: string
  /** 未解决时的自查项，最多 3 条 */
  checklist: string[]
  /** 已解决的回执文案 */
  resolvedText: string
}

/** 示例事件流（示例数据，待审核）：固定 3 条，便于演示与测试 */
export const SAMPLE_EVENTS: readonly LiveEvent[] = [
  { id: 'EV-01', at: '23:42', kind: 'leak_spike', label: '漏气短时升高', confirmed: true },
  { id: 'EV-02', at: '01:15', kind: 'mask_pressure', label: '面罩压迫', confirmed: false },
  { id: 'EV-03', at: '04:05', kind: 'dry_mouth', label: '口干', confirmed: false },
]

const CORRECTIONS: Record<LiveEventKind, UsingCorrection> = {
  leak_spike: {
    kind: 'leak_spike',
    headline: '漏气比刚才高，先把面罩贴合重新做一遍。',
    action: '坐起来，取下再戴一次，头带留一根手指的松紧。',
    checklist: ['密封垫没有卷边', '头带左右对称，不压鼻梁', '还是漏就找人工'],
    resolvedText: '已记录：今晚这次漏气按面罩贴合处理。',
  },
  mask_off: {
    kind: 'mask_off',
    headline: '面罩被摘下了，先说现在哪里不舒服。',
    action: '先坐起来缓一下，再决定要不要继续戴。',
    checklist: ['是不是憋闷或口干', '面罩压得疼不疼', '不想继续就先记录，明早再看'],
    resolvedText: '已记录：今晚中途摘机，明早可以一起看。',
  },
  dry_mouth: {
    kind: 'dry_mouth',
    headline: '口干先喝一口水，再把面罩贴合检查一遍。',
    action: '把湿化器水位补到刻度线内，面罩重新贴合。',
    checklist: ['水位是否够今晚用', '是否张口呼吸', '漏气是否比平时高'],
    resolvedText: '已记录：今晚这次口干按湿化与贴合处理。',
  },
  mask_pressure: {
    kind: 'mask_pressure',
    headline: '压得疼就先松一格头带，别硬扛。',
    action: '松一格头带，把受力点挪开鼻梁或脸颊。',
    checklist: ['头带是否过紧', '面罩尺寸是否合适', '皮肤有没有压红'],
    resolvedText: '已记录：今晚这次压迫按头带松紧处理。',
  },
}

/** 事件 → 即时纠正（纯函数，页面不重算） */
export function buildUsingCorrection(kind: LiveEventKind): UsingCorrection {
  return CORRECTIONS[kind]
}

/** 示例事件流；夜间只保留最近一条，避免打断（§5.3.6） */
export function visibleEvents(night: boolean): readonly LiveEvent[] {
  return night ? SAMPLE_EVENTS.slice(0, 1) : SAMPLE_EVENTS
}

/** 夜间口径：答案更短，只留主行动 + 两个出口 */
export function correctionSentences(correction: UsingCorrection): string[] {
  return [correction.headline, correction.action]
}
