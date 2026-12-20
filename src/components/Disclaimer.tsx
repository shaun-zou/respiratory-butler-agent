/**
 * 声明区（WF-02）。
 * 呈现硬规则：独立成行、不可折叠；SA-6 置顶且不与其他内容混排。
 * 夜间页必须用夜间前景 token，浅色 ink-600 在深色底上不足 4.5:1。
 */
export function Disclaimer({
  text,
  urgent = false,
  tone = 'light',
}: {
  text: string
  urgent?: boolean
  tone?: 'light' | 'night'
}) {
  const normal = tone === 'night' ? 'px-1 py-1 text-meta leading-5 text-night-muted' : 'px-1 py-1 text-meta leading-5 text-ink-600'
  return (
    <p
      className={
        urgent
          ? 'rounded-card border-2 border-action-700 bg-action-50 px-3 py-2 text-sm font-semibold text-action-700'
          : normal
      }
    >
      {text}
    </p>
  )
}
