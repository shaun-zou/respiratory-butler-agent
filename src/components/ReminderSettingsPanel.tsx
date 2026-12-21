/**
 * FE-03 提醒设置面板（M2-3；FR-MON-08/09、§7.4；AC-20a）。
 *
 * 只负责展示与收集草稿，不发请求、不做判定：
 * - 数值全部来自 BE-08 `/api/reminders/quota` 与 RE-03 `/api/reminders/policy`，缺失显示「暂无数据」；
 * - 夜间 23:30–07:00 的安全底线固定展示，并说明「关闭自定义不等于关闭全部静默」；
 * - 关闭自定义不按「不足 5 小时」告警，自定义不足 5 小时时同步说明夜间仍静默（C-9）；
 * - 如实说明当前无法表达「全天静默」（C-3）。
 *
 * 无障碍：320 宽 + 1.5 倍字号靠 flex-wrap / min-w-0 / break-words 自适应；
 * 所有可点元素 ≥44pt（min-h-touch），焦点态沿用全局 :focus-visible（AC-20a）。
 */

import type {
  QuietDraftReview,
  ReminderDraft,
  ReminderQuotaView,
} from '@/lib/profile/reminder-settings'
import {
  ALL_DAY_QUIET_NOTE,
  CUSTOM_OFF_COPY,
  NIGHT_BASELINE_COPY,
  NIGHT_BASELINE_PENETRATION_COPY,
  NIGHT_BASELINE_TITLE,
  effectiveSummary,
  formatCount,
  formatHours,
  intensityOptionCopy,
} from '@/lib/profile/reminder-settings'
import type { ReminderIntensity } from '@/lib/rules/reminder-policy'

export interface ReminderSettingsPanelProps {
  quota: ReminderQuotaView
  /** `/api/reminders/policy` 的静默规则回显；接口失败时为 null */
  silentLabel: string | null
  draft: ReminderDraft
  review: QuietDraftReview
  reason: string
  busy: boolean
  formError: string | null
  notice: string | null
  onReason: (value: string) => void
  onIntensity: (value: ReminderIntensity) => void
  onCustomToggle: (enabled: boolean) => void
  onQuietTime: (which: 'start' | 'end', value: string) => void
  onSave: () => void
  onRestoreDefault: () => void
}

function formatAt(iso: string | null): string {
  if (!iso) return '暂无数据'
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return '暂无数据'
  return at.toLocaleString('zh-CN', { hour12: false })
}

export function ReminderSettingsPanel({
  quota,
  silentLabel,
  draft,
  review,
  reason,
  busy,
  formError,
  notice,
  onReason,
  onIntensity,
  onCustomToggle,
  onQuietTime,
  onSave,
  onRestoreDefault,
}: ReminderSettingsPanelProps) {
  const activeLabel =
    quota.quiet.active === null
      ? '暂无数据（判定时刻缺失）'
      : quota.quiet.active
        ? '当前处于静默：非安全类只记录、不触达'
        : `当前可正常触达（夜间底线仍会在 ${quota.quiet.night.start}–${quota.quiet.night.end} 生效）`

  return (
    <div className="space-y-4">
      {notice ? (
        <p
          aria-live="polite"
          className="rounded-card border border-good-700/40 bg-good-50 p-3 text-sm text-good-700"
        >
          {notice}
        </p>
      ) : null}
      {formError ? (
        <p
          role="alert"
          className="rounded-card border border-watch-700/40 bg-watch-50 p-3 text-sm text-watch-700"
        >
          {formError}
        </p>
      ) : null}

      {/* 当前生效：数值来自 BE-08，缺失一律「暂无数据」 */}
      <section aria-label="当前生效的提醒设置" className="rounded-card border border-line bg-surface p-4" data-testid="fe03-effective">
        <h2 className="text-sm font-medium text-ink-900">当前生效</h2>
        <p className="mt-1 break-words text-sm text-ink-900" data-testid="fe03-effective-summary">
          {effectiveSummary(quota)}
        </p>
        <dl className="mt-2 grid grid-cols-1 gap-y-1 text-meta text-ink-600">
          <div className="min-w-0 break-words">
            <dt className="inline">今日非安全类剩余：</dt>
            <dd className="inline" data-testid="fe03-remaining">
              {formatCount(quota.remaining)}
            </dd>
          </div>
          <div className="min-w-0 break-words">
            <dt className="inline">安全类穿透剩余：</dt>
            <dd className="inline" data-testid="fe03-urgent-remaining">
              {formatCount(quota.urgentRemaining)}
            </dd>
          </div>
          <div className="min-w-0 break-words">
            <dt className="inline">今日已触达：</dt>
            <dd className="inline">{formatCount(quota.counts.deliveredToday)}</dd>
          </div>
          <div className="min-w-0 break-words">
            <dt className="inline">判定时刻：</dt>
            <dd className="inline" data-testid="fe03-at">
              {formatAt(quota.at)}
            </dd>
          </div>
        </dl>
        <p className="mt-2 break-words text-meta text-ink-600" data-testid="fe03-quiet-state">
          {activeLabel}
        </p>
        {quota.quiet.nextResumeAt ? (
          <p className="mt-1 break-words text-meta text-ink-600">
            预计恢复触达：{formatAt(quota.quiet.nextResumeAt)}
          </p>
        ) : null}
        <p className="mt-1 break-words text-meta text-ink-600">{quota.quiet.label}</p>
        {silentLabel ? (
          <p className="mt-1 break-words text-meta text-ink-600">规则回显（RE-03）：{silentLabel}</p>
        ) : (
          <p className="mt-1 break-words text-meta text-ink-600">规则回显（RE-03）：暂无数据</p>
        )}
      </section>

      {/* 夜间安全底线：必须显式，避免被理解成「已关闭所有静默」 */}
      <section
        aria-label={NIGHT_BASELINE_TITLE}
        className="rounded-card border border-watch-700/40 bg-watch-50 p-4"
        data-testid="fe03-night-baseline"
      >
        <h2 className="break-words text-sm font-medium text-watch-700">{NIGHT_BASELINE_TITLE}</h2>
        <p className="mt-1 break-words text-sm text-ink-900">{NIGHT_BASELINE_COPY}</p>
        <p className="mt-1 break-words text-meta text-ink-700">{NIGHT_BASELINE_PENETRATION_COPY}</p>
      </section>

      {/* 强度三档：数值取自接口 tiers */}
      <section aria-labelledby="fe03-intensity-title" className="rounded-card border border-line bg-surface p-4">
        <h2 id="fe03-intensity-title" className="text-sm font-medium text-ink-900">
          提醒强度
        </h2>
        <p className="mt-1 break-words text-meta text-ink-600">
          只改变哪些提醒会主动打扰、每日上限与渠道，不改变医学判定与话术。
        </p>
        {quota.tiers.length > 0 ? (
          <div role="group" aria-label="提醒强度三档" className="mt-2 grid grid-cols-1 gap-2">
            {quota.tiers.map((tier) => {
              const selected = draft.intensity === tier.intensity
              return (
                <button
                  key={tier.intensity}
                  type="button"
                  aria-pressed={selected}
                  data-testid={`fe03-intensity-${tier.intensity}`}
                  onClick={() => onIntensity(tier.intensity)}
                  className={`flex min-h-touch min-w-0 flex-wrap items-center justify-between gap-2 rounded-control border px-3 py-2 text-left transition-colors duration-[120ms] active:bg-surface-2 ${
                    selected ? 'border-brand-700 bg-brand-50 text-ink-900' : 'border-line-strong text-ink-700'
                  }`}
                >
                  <span className="break-words text-sm">{tier.label}</span>
                  <span className="min-w-0 break-words text-meta text-ink-600">{intensityOptionCopy(tier)}</span>
                </button>
              )
            })}
          </div>
        ) : (
          <p className="mt-2 text-meta text-ink-600">暂无数据（接口未返回档位表）。</p>
        )}
        <p className="mt-2 break-words text-meta text-ink-600">
          选择后点「保存并立即生效」，判定与配额会按新档位重新计算，无需重启。
        </p>
      </section>

      {/* 自定义免打扰：只能加严；关闭只关闭自定义时段 */}
      <section aria-labelledby="fe03-quiet-title" className="rounded-card border border-line bg-surface p-4">
        <h2 id="fe03-quiet-title" className="text-sm font-medium text-ink-900">
          自定义免打扰
        </h2>
        <p className="mt-1 break-words text-meta text-ink-600">
          自定义时段只会在夜间 {quota.quiet.night.start}–{quota.quiet.night.end} 之外加严，不能缩短或关闭夜间底线。
        </p>

        <label className="mt-2 flex min-h-touch cursor-pointer items-start gap-2 text-sm text-ink-900">
          <input
            type="checkbox"
            checked={draft.customEnabled}
            data-testid="fe03-custom-toggle"
            onChange={(e) => onCustomToggle(e.target.checked)}
            className="mt-1 h-4 w-4 shrink-0"
          />
          <span className="min-w-0 break-words">开启自定义免打扰（只在夜间底线之外加严）</span>
        </label>

        {draft.customEnabled ? (
          <div className="mt-2 grid grid-cols-1 gap-2">
            <label className="min-w-0 break-words text-meta text-ink-600">
              开始
              <input
                type="time"
                value={draft.quietStart}
                data-testid="fe03-quiet-start"
                onChange={(e) => onQuietTime('start', e.target.value)}
                className="mt-1 min-h-touch w-full min-w-0 rounded-control border border-line-strong px-2 text-sm"
              />
            </label>
            <label className="min-w-0 break-words text-meta text-ink-600">
              结束
              <input
                type="time"
                value={draft.quietEnd}
                data-testid="fe03-quiet-end"
                onChange={(e) => onQuietTime('end', e.target.value)}
                className="mt-1 min-h-touch w-full min-w-0 rounded-control border border-line-strong px-2 text-sm"
              />
            </label>
          </div>
        ) : (
          <p className="mt-2 break-words text-sm text-ink-700" data-testid="fe03-quiet-off">
            {CUSTOM_OFF_COPY}
          </p>
        )}

        <div
          className={`mt-2 rounded-card border p-2 ${
            review.blockedReason || review.underFiveHours
              ? 'border-watch-700/40 bg-watch-50'
              : 'border-line bg-canvas'
          }`}
          data-testid="fe03-quiet-review"
        >
          <p className="break-words text-sm text-ink-900">{review.headline}</p>
          <p className="mt-1 break-words text-meta text-ink-700">{review.detail}</p>
          {review.hours !== null ? (
            <p className="mt-1 break-words text-meta text-ink-600">
              自定义时段 {formatHours(review.hours)} · 合并夜间后实际静默 {formatHours(review.unionHours)}
            </p>
          ) : null}
          {review.blockedReason ? (
            <p className="mt-1 break-words text-meta text-watch-700">{review.blockedReason}</p>
          ) : null}
          {review.warnings.map((warning) => (
            <p key={warning} className="mt-1 break-words text-meta text-watch-700">
              {warning}
            </p>
          ))}
        </div>

        <p className="mt-2 break-words text-meta text-ink-600" data-testid="fe03-all-day-note">
          {ALL_DAY_QUIET_NOTE}
        </p>
      </section>

      {/* 保存与一键回默认 */}
      <section aria-labelledby="fe03-save-title" className="rounded-card border border-line bg-surface p-4">
        <h2 id="fe03-save-title" className="text-sm font-medium text-ink-900">
          保存
        </h2>
        <label className="mt-2 block break-words text-meta text-ink-600">
          变更理由（必填，会保留在版本记录里）
          <input
            value={reason}
            data-testid="fe03-reason"
            onChange={(e) => onReason(e.target.value)}
            placeholder="例如：夜间想更安静"
            className="mt-1 min-h-touch w-full min-w-0 rounded-control border border-line-strong px-2 text-sm"
          />
        </label>
        <div className="mt-2 flex flex-col gap-2">
          <button
            type="button"
            data-testid="fe03-save"
            onClick={onSave}
            disabled={busy || review.blockedReason !== null}
            className="min-h-touch w-full rounded-control bg-brand-700 px-3 text-sm text-white transition-colors duration-[120ms] active:bg-brand-800 disabled:opacity-40"
          >
            {busy ? '保存中…' : '保存并立即生效'}
          </button>
          <button
            type="button"
            data-testid="fe03-restore"
            onClick={onRestoreDefault}
            disabled={busy}
            className="min-h-touch w-full rounded-control border border-line-strong px-3 text-sm text-ink-700 transition-colors duration-[120ms] active:bg-surface-2 disabled:opacity-40"
          >
            一键回默认
          </button>
        </div>
        <p className="mt-2 break-words text-meta text-ink-600">
          一键回默认 = 强度「默认」+ 免打扰 23:30–07:00；会写入版本记录，可在「方案与画像」回滚。
        </p>
      </section>

      <p className="break-words text-meta text-ink-600">{quota.push.note}</p>
      <p className="break-words text-meta text-ink-600">{quota.consistency.note}</p>
      <p className="break-words text-meta text-ink-600">
        本页只调整提醒触达方式，不改变医学判定与话术，也不做跨用户比较。
      </p>
    </div>
  )
}
