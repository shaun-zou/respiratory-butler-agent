/**
 * 首页与对话空态快捷卡片（单一来源）。
 *
 * 每张卡片的展示标题与发送进对话的文本必须完全一致；
 * `label` 由 `prompt` 派生，测试会逐张断言 `label === prompt`。
 */

export interface QuickAsk {
  label: string
  prompt: string
  /** 能力范围标注，例如「近 7 天」 */
  note?: string
}

function card(prompt: string, note?: string): QuickAsk {
  return note ? { label: prompt, prompt, note } : { label: prompt, prompt }
}

export const QUICK_ASKS: readonly QuickAsk[] = [
  card('昨晚漏气为什么高'),
  // 单夜 AHI 结论超出 M1，改为近 7 天趋势并标注范围
  card('这周 AHI 趋势怎么样', '近 7 天'),
  card('这周趋势怎么样'),
]
