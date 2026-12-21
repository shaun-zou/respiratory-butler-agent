'use client'

/**
 * FE-03 提醒设置页（M2-3；FR-MON-08/09、§7.4；AC-20a 主、AC-18 部分证据）。
 *
 * 能力：
 * - 强度三档（low/normal/high）切换，档位说明来自 `/api/reminders/quota` 的 `tiers`；
 * - 自定义免打扰起止时间；关闭自定义写入零长度窗口（07:00–07:00），只关闭自定义时段；
 * - 一键回默认（强度 normal + 免打扰 23:30–07:00），写入 profile 版本记录；
 * - 保存后重新读取 BE-08 / RE-03 接口，按新设置判定，无需重启。
 *
 * 数据来源：`/api/reminders/quota`（BE-08）、`/api/reminders/policy`（RE-03）、
 * `/api/profile`（既有配置落库，BE-08 读取同一份 profile）。本页不改接口、不改判定、不发推送。
 * 夜间 23:30–07:00 是固定安全底线，自定义只能加严；文案不出现「已关闭所有静默」。
 */

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { AppBar, AppBarAction } from '@/components/AppBar'
import { Disclaimer } from '@/components/Disclaimer'
import { PlaceholderBadge } from '@/components/PlaceholderBadge'
import { ReminderSettingsPanel } from '@/components/ReminderSettingsPanel'
import { StateBlock } from '@/components/cards'
import { disclaimerText } from '@/lib/guard/disclaimers'
import {
  draftFromQuota,
  quietPatchOf,
  reviewQuietDraft,
  type ReminderDraft,
  type ReminderQuotaView,
} from '@/lib/profile/reminder-settings'

interface LoadedState {
  quota: ReminderQuotaView
  silentLabel: string | null
}

/** 同时读取 BE-08 配额快照与 RE-03 规则回显；policy 失败不拖垮整页 */
async function fetchState(at: string | null): Promise<LoadedState> {
  const query = at ? `?at=${encodeURIComponent(at)}` : ''
  const [quotaRes, policyRes] = await Promise.all([
    fetch(`/api/reminders/quota${query}`, { cache: 'no-store' }),
    fetch(`/api/reminders/policy${query}`, { cache: 'no-store' }),
  ])
  if (!quotaRes.ok) throw new Error('quota')
  const quota = (await quotaRes.json()) as ReminderQuotaView
  let silentLabel: string | null = null
  if (policyRes.ok) {
    const policy = (await policyRes.json()) as { silent?: { label?: unknown } }
    if (typeof policy.silent?.label === 'string') silentLabel = policy.silent.label
  }
  return { quota, silentLabel }
}

/**
 * 证据/复核专用：`?at=<带时区的 ISO 时间>` 原样转发给两个只读 GET。
 * 只影响读取时刻，不改变接口与判定；不带参数时按服务器当前时间。
 */
function readAtParam(): string | null {
  if (typeof window === 'undefined') return null
  const raw = new URLSearchParams(window.location.search).get('at')
  if (!raw) return null
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(raw)) return null
  return Number.isNaN(Date.parse(raw)) ? null : raw
}

export default function ReminderSettingsPage() {
  const [quota, setQuota] = useState<ReminderQuotaView | null>(null)
  const [silentLabel, setSilentLabel] = useState<string | null>(null)
  const [draft, setDraft] = useState<ReminderDraft | null>(null)
  const [atParam, setAtParam] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  async function load(applyDraft: boolean, atOverride?: string | null) {
    setLoading(true)
    setLoadError(null)
    try {
      const next = await fetchState(atOverride === undefined ? atParam : atOverride)
      setQuota(next.quota)
      setSilentLabel(next.silentLabel)
      if (applyDraft) setDraft(draftFromQuota(next.quota))
    } catch {
      setLoadError('这次没加载出来，可以稍后再试。')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    const at = readAtParam()
    setAtParam(at)
    void load(true, at)
  }, [])

  /** 写入 profile 后立刻重读接口，证明「保存即生效」；刷新失败不吞掉已保存事实 */
  async function persist(
    patch: Record<string, unknown>,
    reasonText: string,
    successText: string,
  ): Promise<boolean> {
    setBusy(true)
    setFormError(null)
    setNotice(null)
    try {
      const res = await fetch('/api/profile', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'update', block: 'reminder', patch, reason: reasonText }),
      })
      const payload = (await res.json().catch(() => null)) as { error?: unknown } | null
      if (!res.ok) {
        setFormError(typeof payload?.error === 'string' ? payload.error : '保存失败，请稍后再试。')
        return false
      }
      try {
        const next = await fetchState(atParam)
        setQuota(next.quota)
        setSilentLabel(next.silentLabel)
        setDraft(draftFromQuota(next.quota))
        setNotice(successText)
      } catch {
        setNotice(`${successText}（重新读取失败，可稍后重试查看当前生效状态。）`)
      }
      return true
    } catch {
      setFormError('保存失败，请检查网络后再试。')
      return false
    } finally {
      setBusy(false)
    }
  }

  async function save() {
    if (!draft || !quota) return
    const review = reviewQuietDraft(draft)
    if (review.blockedReason) {
      setFormError(review.blockedReason)
      return
    }
    if (reason.trim() === '') {
      setFormError('请填写变更理由（会保留在版本记录里）。')
      return
    }
    const patch = { ...quietPatchOf(draft), frequency: draft.intensity }
    const ok = await persist(patch, reason.trim(), '已保存，已按新设置判定（无需重启）。')
    if (ok) setReason('')
  }

  async function restoreDefault() {
    if (!quota) return
    const fallback = quota.defaultPolicy
    const quietStart = fallback.quietWindow.start
    const quietEnd = fallback.quietWindow.end
    const intensity = fallback.intensity
    const ok = await persist(
      { quietStart, quietEnd, frequency: intensity },
      `一键恢复默认（强度：${intensity === 'normal' ? '默认' : intensity}；免打扰：${quietStart}–${quietEnd}）`,
      '已恢复默认，并已即时生效。',
    )
    if (!ok) return
    setReason('')
  }

  const review = draft ? reviewQuietDraft(draft) : null

  return (
    <main
      className="mx-auto flex min-h-dvh max-w-md flex-col gap-4 px-4 py-6"
      data-testid="fe03-page"
    >
      <AppBar
        title="提醒设置"
        badge={<PlaceholderBadge />}
        backHref="/settings/profile"
        backLabel="方案与画像"
        right={
          <AppBarAction href="/handoff" label="转人工">
            转人工
          </AppBarAction>
        }
      />

      {atParam ? (
        <p
          className="rounded-card border border-line bg-canvas p-2 break-words text-meta text-ink-600"
          data-testid="fe03-at-mode"
        >
          证据模式：判定时刻固定为 {atParam}（只影响读取两个只读接口，不改变保存与判定规则）。
        </p>
      ) : null}

      {loadError ? (
        <>
          <StateBlock
            kind="degraded"
            text={loadError}
            action={{ label: '重试', onClick: () => void load(true) }}
            secondaryAction={{ label: '返回首页', href: '/' }}
          />
          <Link
            href="/handoff"
            className="inline-flex min-h-touch min-w-touch items-center justify-center self-start text-sm text-ink-700 underline transition-colors duration-[120ms] active:bg-surface-2"
          >
            转人工
          </Link>
        </>
      ) : null}

      {loading && !quota ? (
        <div className="space-y-2" aria-busy="true">
          <div className="h-24 animate-pulse rounded-card bg-surface-2" />
          <div className="h-24 animate-pulse rounded-card bg-surface-2" />
          <div className="h-24 animate-pulse rounded-card bg-surface-2" />
        </div>
      ) : null}

      {quota && draft && review ? (
        <ReminderSettingsPanel
          quota={quota}
          silentLabel={silentLabel}
          draft={draft}
          review={review}
          reason={reason}
          busy={busy}
          formError={formError}
          notice={notice}
          onReason={setReason}
          onIntensity={(intensity) => setDraft({ ...draft, intensity })}
          onCustomToggle={(enabled) => setDraft({ ...draft, customEnabled: enabled })}
          onQuietTime={(which, value) =>
            setDraft(which === 'start' ? { ...draft, quietStart: value } : { ...draft, quietEnd: value })
          }
          onSave={() => void save()}
          onRestoreDefault={() => void restoreDefault()}
        />
      ) : null}

      <Disclaimer text={disclaimerText('SA-1')} />
    </main>
  )
}
