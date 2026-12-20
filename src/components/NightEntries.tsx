/**
 * 夜间模式的「夜间可以做什么」入口（PG-13 / FR-MON-12 / AC-27）。
 *
 * 夜间不可跳转 `/capabilities`、`/sessions` 等白天页面（会被夜间守卫拦回）。
 * 这里改为页内面板，只保留三件最急的事：说说哪里不舒服、转人工、明早看报告；
 * 「明早看报告」是不可点的信息行（不是禁用按钮），避免看起来像坏掉的功能。
 * 入口与可点项保持 44pt 触控目标，native button 支持键盘与 aria-expanded。
 */

import { PlaceholderBadge } from '@/components/PlaceholderBadge'

export const NIGHT_PANEL_TITLE = '夜间可以做什么'
export const NIGHT_PANEL_NOTE = '现在只保留三件最急的事；其他功能明早可用。'
export const NIGHT_EMERGENCY_NOTE = '胸痛、明显气促、晕厥或意识不清，请立即拨打 120。'

export interface NightEntryItem {
  id: 'symptom' | 'handoff' | 'report'
  title: string
  note: string
  /** null 表示不可点的信息行 */
  action: string | null
}

export const NIGHT_ENTRY_ITEMS: readonly NightEntryItem[] = [
  {
    id: 'symptom',
    title: '说说哪里不舒服',
    note: '漏气、憋闷、口干、面罩压迫，说一句就行。',
    action: '开始说',
  },
  {
    id: 'handoff',
    title: '转人工',
    note: '持续不舒服、说不清，或需要人帮你处理。',
    action: '转人工',
  },
  {
    id: 'report',
    title: '明早看报告',
    note: '夜间不展开报告和趋势，明早 7 点后可在首页查看。',
    action: null,
  },
]

export interface NightEntriesProps {
  open: boolean
  onToggle: () => void
  onSelect: (id: 'symptom' | 'handoff') => void
  triggerLabel?: string
  panelId: string
}

/** 夜间安全入口 + 页内面板：不产生任何页面跳转；整页只允许一个实例（唯一入口） */
export function NightEntries({
  open,
  onToggle,
  onSelect,
  triggerLabel = NIGHT_PANEL_TITLE,
  panelId,
}: NightEntriesProps) {
  return (
    <div className="w-full">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={onToggle}
        className="inline-flex min-h-touch min-w-touch items-center justify-center rounded-control border border-night-line bg-night-surface px-3 text-meta text-night-text transition-colors duration-[120ms] active:bg-night-line"
      >
        {triggerLabel}
      </button>
      {open ? (
        <div
          id={panelId}
          className="mt-2 rounded-card border border-night-line bg-night-surface p-3"
          role="group"
          aria-label={NIGHT_PANEL_TITLE}
        >
          <p className="text-sm font-medium text-night-text">
            {NIGHT_PANEL_TITLE}
            <PlaceholderBadge />
          </p>
          <p className="mt-0.5 text-meta text-night-text">{NIGHT_PANEL_NOTE}</p>
          <div className="mt-2 flex flex-col gap-2">
            {NIGHT_ENTRY_ITEMS.map((item) =>
              item.action === null ? (
                // 不可点的信息行：只读，不渲染 button/链接
                <div key={item.id} className="rounded-card border border-night-line bg-night-bg px-3 py-2 text-sm text-night-text">
                  <p className="font-medium">{item.title}</p>
                  <p className="mt-0.5 text-meta">{item.note}</p>
                </div>
              ) : (
                <div key={item.id} className="rounded-card border border-night-line bg-night-bg px-3 py-2 text-sm text-night-text">
                  <p className="font-medium">{item.title}</p>
                  <p className="mt-0.5 text-meta">{item.note}</p>
                  <button
                    type="button"
                    onClick={() => onSelect(item.id as 'symptom' | 'handoff')}
                    className="mt-1 min-h-touch min-w-touch rounded-control border border-night-line bg-night-surface px-3 text-sm text-night-text transition-colors duration-[120ms] active:bg-night-line"
                  >
                    {item.action}
                  </button>
                </div>
              ),
            )}
          </div>
          <p className="mt-2 text-meta text-night-danger">{NIGHT_EMERGENCY_NOTE}</p>
        </div>
      ) : null}
    </div>
  )
}
