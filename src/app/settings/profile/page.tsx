'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { AppBar, AppBarAction } from '@/components/AppBar'
import { Disclaimer } from '@/components/Disclaimer'
import { PlaceholderBadge } from '@/components/PlaceholderBadge'
import { StateBlock } from '@/components/cards'
import { disclaimerText } from '@/lib/guard/disclaimers'
import {
  FREQUENCY_LABEL,
  GOAL_LABEL,
  STYLE_LABEL,
  type ProfileBlockKey,
  type ProfileBlockView,
  type ProfileConfig,
} from '@/lib/profile/config'

interface LoadState {
  config: ProfileConfig
  blocks: ProfileBlockView[]
  history: Array<{ at: string; block: ProfileBlockKey; action: string; reason: string }>
}

/**
 * PG-12 方案与画像配置（FR-PREP-06/07/08/09；AC-08/AC-11）。
 * 四块配置，每块保留上一版与理由，可一键回滚。
 */
export default function ProfileSettingsPage() {
  const [data, setData] = useState<LoadState | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [editing, setEditing] = useState<ProfileBlockKey | null>(null)
  const [reason, setReason] = useState('')
  const [draft, setDraft] = useState<Record<string, unknown>>({})

  async function load() {
    setError(null)
    try {
      const res = await fetch('/api/profile')
      const d = await res.json()
      if (!res.ok) throw new Error('加载失败')
      setData(d as LoadState)
    } catch {
      setError('这次没加载出来，可以稍后再试。')
    }
  }

  useEffect(() => {
    void load()
  }, [])

  async function submit(block: ProfileBlockKey, action: 'update' | 'rollback', patch?: Record<string, unknown>) {
    setError(null)
    setNotice(null)
    const res = await fetch('/api/profile', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action, block, patch, reason }),
    })
    const d = await res.json()
    if (!res.ok) {
      setError(typeof d.error === 'string' ? d.error : '保存失败')
      return
    }
    setData({ config: d.config, blocks: d.blocks, history: d.history } as LoadState)
    setNotice(action === 'rollback' ? '已回滚到上一版。' : '已保存，旧版本保留可回滚。')
    setEditing(null)
    setReason('')
    setDraft({})
  }

  function begin(block: ProfileBlockKey) {
    if (!data) return
    setEditing(block)
    setReason('')
    const c = data.config
    if (block === 'sleep') setDraft({ ...c.sleep })
    else if (block === 'goal') setDraft({ type: c.goal.type })
    else if (block === 'reminder') setDraft({ ...c.reminder })
    else setDraft({ style: c.style })
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-4 px-4 py-6">
      <AppBar
        title={
          <>
            方案与画像
            <PlaceholderBadge />
          </>
        }
        backHref="/"
        backLabel="首页"
        right={
          <AppBarAction href="/settings/privacy" label="隐私">
            隐私
          </AppBarAction>
        }
      />

      {error ? (
        <>
          <StateBlock
            kind="degraded"
            text={error}
            action={{ label: '重试', onClick: () => void load() }}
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
      {notice ? (
        <p className="rounded-card border border-good-700/40 bg-good-50 p-3 text-sm text-good-700">{notice}</p>
      ) : null}
      {!data && !error ? (
        <div className="space-y-2" aria-busy="true">
          <div className="h-20 animate-pulse rounded-card bg-surface-2" />
          <div className="h-20 animate-pulse rounded-card bg-surface-2" />
        </div>
      ) : null}

      {data?.blocks.map((block) => (
        <section key={block.key} className="rounded-card border border-line bg-surface p-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-sm font-medium text-ink-900">{block.label}</p>
              <p className="mt-1 text-meta text-ink-600">{block.hint}</p>
            </div>
            <div className="flex shrink-0 gap-1">
              <button
                type="button"
                onClick={() => begin(block.key)}
                className="min-h-touch min-w-touch rounded-control border border-line-strong px-2 text-meta transition-colors duration-[120ms] active:bg-surface-2"
              >
                修改
              </button>
              <button
                type="button"
                disabled={!block.previousSummary}
                onClick={() => void submit(block.key, 'rollback')}
                className="min-h-touch min-w-touch rounded-control border border-line-strong px-2 text-meta disabled:opacity-40 transition-colors duration-[120ms] active:bg-surface-2"
              >
                回滚
              </button>
            </div>
          </div>
          <p className="mt-2 text-sm text-ink-900">{block.summary}</p>
          {block.previousSummary ? (
            <p className="mt-1 text-meta text-ink-600">上一版：{block.previousSummary}</p>
          ) : (
            <p className="mt-1 text-meta text-ink-600">还没有上一版</p>
          )}
          {block.warning ? (
            <p className="mt-2 rounded-card border border-watch-700/40 bg-watch-50 p-2 text-meta text-watch-700">
              {block.warning}
            </p>
          ) : null}

          {editing === block.key ? (
            <div className="mt-3 space-y-2 rounded-card border border-line p-2">
              {block.key === 'sleep' ? (
                <div className="flex gap-2">
                  <label className="flex-1 text-meta text-ink-600">
                    入睡
                    <input
                      type="time"
                      value={String(draft.start ?? '23:30')}
                      onChange={(e) => setDraft({ ...draft, start: e.target.value })}
                      className="mt-1 block w-full rounded-control border border-line-strong px-2 py-1 text-sm"
                    />
                  </label>
                  <label className="flex-1 text-meta text-ink-600">
                    起床
                    <input
                      type="time"
                      value={String(draft.end ?? '07:00')}
                      onChange={(e) => setDraft({ ...draft, end: e.target.value })}
                      className="mt-1 block w-full rounded-control border border-line-strong px-2 py-1 text-sm"
                    />
                  </label>
                </div>
              ) : null}

              {block.key === 'goal' ? (
                <div className="flex flex-wrap gap-1">
                  {(Object.keys(GOAL_LABEL) as Array<keyof typeof GOAL_LABEL>).map((key) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setDraft({ type: key })}
                      className={`min-h-touch rounded-control border px-2 text-meta ${
                        draft.type === key ? 'border-brand-700 text-ink-900' : 'border-line-strong text-ink-600'
                      } transition-colors duration-[120ms] active:bg-surface-2`}
                    >
                      {GOAL_LABEL[key]}
                    </button>
                  ))}
                </div>
              ) : null}

              {block.key === 'reminder' ? (
                <>
                  <div className="flex gap-2">
                    <label className="flex-1 text-meta text-ink-600">
                      免打扰开始
                      <input
                        type="time"
                        value={String(draft.quietStart ?? '23:30')}
                        onChange={(e) => setDraft({ ...draft, quietStart: e.target.value })}
                        className="mt-1 block w-full rounded-control border border-line-strong px-2 py-1 text-sm"
                      />
                    </label>
                    <label className="flex-1 text-meta text-ink-600">
                      免打扰结束
                      <input
                        type="time"
                        value={String(draft.quietEnd ?? '07:00')}
                        onChange={(e) => setDraft({ ...draft, quietEnd: e.target.value })}
                        className="mt-1 block w-full rounded-control border border-line-strong px-2 py-1 text-sm"
                      />
                    </label>
                  </div>
                  <div className="flex gap-1">
                    {(Object.keys(FREQUENCY_LABEL) as Array<keyof typeof FREQUENCY_LABEL>).map((key) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setDraft({ ...draft, frequency: key })}
                        className={`min-h-touch flex-1 rounded-control border px-2 text-meta ${
                          draft.frequency === key ? 'border-brand-700 text-ink-900' : 'border-line-strong text-ink-600'
                        } transition-colors duration-[120ms] active:bg-surface-2`}
                      >
                        {FREQUENCY_LABEL[key]}
                      </button>
                    ))}
                  </div>
                </>
              ) : null}

              {block.key === 'style' ? (
                <div className="flex gap-1">
                  {(Object.keys(STYLE_LABEL) as Array<keyof typeof STYLE_LABEL>).map((key) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setDraft({ style: key })}
                      className={`min-h-touch flex-1 rounded-control border px-2 text-meta ${
                        draft.style === key ? 'border-brand-700 text-ink-900' : 'border-line-strong text-ink-600'
                      } transition-colors duration-[120ms] active:bg-surface-2`}
                    >
                      {STYLE_LABEL[key]}
                    </button>
                  ))}
                </div>
              ) : null}

              <input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="为什么改（必填，会保留在版本记录里）"
                className="min-h-touch w-full rounded-control border border-line-strong px-2 text-sm"
              />
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => void submit(block.key, 'update', draft)}
                  className="min-h-touch flex-1 rounded-control bg-brand-700 text-sm text-white transition-colors duration-[120ms] active:bg-brand-800"
                >
                  保存这一版
                </button>
                <button
                  type="button"
                  onClick={() => setEditing(null)}
                  className="min-h-touch rounded-control border border-line-strong px-3 text-sm transition-colors duration-[120ms] active:bg-surface-2"
                >
                  取消
                </button>
              </div>
            </div>
          ) : null}
        </section>
      ))}

      {data && data.history.length > 0 ? (
        <section className="rounded-card border border-line bg-surface p-4">
          <h2 className="text-sm font-medium text-ink-700">最近变更</h2>
          <ul className="mt-2 space-y-1 text-meta text-ink-600">
            {data.history.map((h, i) => (
              <li key={`${h.at}-${i}`}>
                {new Date(h.at).toLocaleString('zh-CN', { hour12: false })} · {h.block} ·{' '}
                {h.action === 'rollback' ? '回滚' : '修改'} · {h.reason}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <p className="text-meta text-ink-600">
        目标冲突时以医嘱为准；引导风格只影响文案长度与追问次数，不影响安全提示与声明。
      </p>
      <Disclaimer text={disclaimerText('SA-1')} />
    </main>
  )
}
