/**
 * 数据量标注（UI-1，设计规范 §7.3）。
 * B 级数据只能出结论 + 有数据的夜晚数，不展示趋势斜率；文案与 EX-03 一致。
 */
export function SampleNote({ nights }: { nights: number }) {
  return <span className="text-meta text-ink-600">参考了 {nights} 个夜晚</span>
}
