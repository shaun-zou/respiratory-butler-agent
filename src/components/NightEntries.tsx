/**
 * 夜间模式的「我能做什么」入口（PG-13 / AC-27）。
 *
 * 夜间不可跳转 `/capabilities`、`/sessions` 等白天页面（会被夜间守卫拦回）。
 * 这里改为打开页内底部面板，只列夜间可用项：不适应答、转人工、明早看报告；
 * 入口与每项都保持 44pt 触控目标，native button 支持键盘与 aria-expanded。
 */

import { PlaceholderBadge } from '@/components/PlaceholderBadge'

export interface NightEntryItem {
  id: 'symptom' | 'handoff' | 'report'
  label: string
  note: string
  disabled?: boolean
}

export const NIGHT_ENTRY_ITEMS: readonly NightEntryItem[] = [
  { id: 'symptom', label: '不适应答', note: '直接说哪里不舒服' },
  { id: 'handoff', label: '转人工', note: '交给人工同事' },
  { id: 'report', label: '明早看报告', note: '明早 6 点后在首页看晨间摘要', disabled: true },
]

export interface NightEntriesProps {
  open: boolean
  onToggle: () => void
  onSelect: (id: 'symptom' | 'handoff') => void
  triggerLabel?: string
  panelId: string
  /** 触发按钮由外部提供时只渲染面板 */
  hideTrigger?: boolean
}

/** 夜间安全入口 + 页内面板：不产生任何页面跳转 */
export function NightEntries({
  open,
  onToggle,
  onSelect,
  triggerLabel = '我能做什么',
  panelId,
  hideTrigger = false,
}: NightEntriesProps) {
  return (
    <div className="w-full">
      {hideTrigger ? null : (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={onToggle}
          className="inline-flex min-h-touch min-w-touch items-center justify-center rounded border border-night-line px-3 text-meta text-night-text"
        >
          {triggerLabel}
        </button>
      )}
      {open ? (
        <div
          id={panelId}
          className="mt-2 rounded-card border border-night-line bg-night-bg p-3"
          role="group"
          aria-label="夜间可用"
        >
          <p className="text-meta text-night-text">
            夜间可用
            <PlaceholderBadge />
          </p>
          <div className="mt-2 flex flex-col gap-2">
            {NIGHT_ENTRY_ITEMS.map((item) =>
              item.disabled ? (
                <button
                  key={item.id}
                  type="button"
                  disabled
                  aria-disabled="true"
                  className="min-h-touch rounded border border-night-line px-3 py-2 text-left text-sm text-night-text opacity-60"
                >
                  {item.label}
                  <span className="ml-2 text-meta">{item.note}</span>
                </button>
              ) : (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelect(item.id as 'symptom' | 'handoff')}
                  className="min-h-touch rounded border border-night-line px-3 py-2 text-left text-sm text-night-text"
                >
                  {item.label}
                  <span className="ml-2 text-meta">{item.note}</span>
                </button>
              ),
            )}
          </div>
        </div>
      ) : null}
    </div>
  )
}
