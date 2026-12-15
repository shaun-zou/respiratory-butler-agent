/**
 * 声明区（WF-02）。
 * 呈现硬规则：独立成行、不可折叠；SA-6 置顶且不与其他内容混排。
 */
export function Disclaimer({ text, urgent = false }: { text: string; urgent?: boolean }) {
  return (
    <p
      className={
        urgent
          ? 'rounded border-2 border-red-600 bg-red-50 px-3 py-2 text-sm font-semibold text-red-900'
          : 'px-1 py-1 text-[12px] leading-5 text-slate-500'
      }
    >
      {text}
    </p>
  )
}
