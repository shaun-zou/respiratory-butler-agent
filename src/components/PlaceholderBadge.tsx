export function PlaceholderBadge({ label = '示例' }: { label?: string }) {
  return (
    <span
      className="ml-1 inline-block rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-medium text-amber-800"
      title="占位数据，Phase 2 上线前替换"
    >
      {label}
    </span>
  )
}
