/**
 * 快捷卡片（出口）只让最新一轮助手回复可点。
 *
 * 历史轮次的卡片一律灰化为只读文字（span，无 button/Link、无 onClick/href、不可聚焦），
 * 避免用户回点旧卡片重复发送或再次建单；全局动作（转人工、120）仍走独立入口。
 */

export function latestAssistantIndex(turns: readonly { role: string }[]): number {
  for (let i = turns.length - 1; i >= 0; i--) {
    if (turns[i]?.role === 'assistant') return i
  }
  return -1
}

/** 当前这一轮是否是最后一轮助手回复（只有它渲染可点卡片） */
export function isLatestAssistantTurn(turns: readonly { role: string }[], index: number): boolean {
  return index === latestAssistantIndex(turns)
}
