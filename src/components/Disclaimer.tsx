/**
 * 声明区（WF-02）。
 * 呈现硬规则：独立成行、不可折叠；SA-6 置顶且不与其他内容混排。
 */
export function Disclaimer({ text, urgent = false }: { text: string; urgent?: boolean }) {
  return (
    <p
      className={
        urgent
          ? 'rounded border-2 border-action-700 bg-action-50 px-3 py-2 text-sm font-semibold text-action-700'
          : 'px-1 py-1 text-meta leading-5 text-ink-600'
      }
    >
      {text}
    </p>
  )
}
