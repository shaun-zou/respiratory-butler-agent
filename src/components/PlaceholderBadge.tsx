/**
 * 示例/占位数据徽标（UI-1，设计规范 §0.2 第 5 条、§12.2 I6）。
 *
 * 用户已拍板：示例数据先统一标注「示例数据，待审核」，
 * 覆盖阈值、知识库条目与种子数据相关展示位置；不得只靠颜色区分。
 */
export const SAMPLE_DATA_LABEL = '示例数据，待审核'

export function PlaceholderBadge({ label = SAMPLE_DATA_LABEL }: { label?: string }) {
  return (
    <span
      className="ml-1 inline-block rounded-full border border-watch-700/40 bg-watch-50 px-1.5 py-0.5 align-middle text-meta font-medium text-watch-700"
      title="示例/占位数据，待审核确认后替换"
    >
      {label}
    </span>
  )
}
