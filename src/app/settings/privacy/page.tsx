'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { PlaceholderBadge } from '@/components/PlaceholderBadge'
import { StateBlock } from '@/components/cards'
import type { ConsentItemView } from '@/lib/privacy/consents'

interface PrivacyState {
  consents: ConsentItemView[]
  shareLinks: { active: boolean; count: number }
  exportScope: string
  deleteScope: string
  counts: { messages: number; handoffs: number; segments: number }
}

/**
 * PG-20 隐私与授权中心（DP-01~04，AC-05）。
 * 逐项授权撤回、数据导出、注销与删除。
 */
export default function PrivacyPage() {
  const [data, setData] = useState<PrivacyState | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [confirmed, setConfirmed] = useState(false)
  const [deleting, setDeleting] = useState(false)

  async function load() {
    try {
      const res = await fetch('/api/privacy')
      const d = await res.json()
      if (!res.ok) throw new Error('加载失败')
      setData(d as PrivacyState)
    } catch {
      setError('这次没加载出来，可以稍后再试。')
    }
  }

  useEffect(() => {
    void load()
  }, [])

  async function toggle(item: ConsentItemView) {
    setError(null)
    setNotice(null)
    const res = await fetch('/api/privacy/consents', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ key: item.key, granted: !item.granted }),
    })
    const d = await res.json()
    if (!res.ok) {
      setError(typeof d.error === 'string' ? d.error : '操作失败')
      return
    }
    setData((prev) => (prev ? { ...prev, consents: d.consents, shareLinks: d.shareLinks } : prev))
    setNotice(d.notice)
  }

  async function removeAll() {
    setDeleting(true)
    setError(null)
    try {
      const res = await fetch('/api/privacy/delete', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ confirm: 'DELETE' }),
      })
      const d = await res.json()
      if (!res.ok) throw new Error('删除失败')
      setNotice(`已删除本机数据。${d.kept?.reason ?? ''}`)
      setConfirmed(false)
      await load()
    } catch {
      setError('这次没删除成功，可以稍后再试。')
    } finally {
      setDeleting(false)
    }
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-4 px-4 py-6">
      <header className="flex items-center justify-between">
        <Link href="/settings/profile" className="inline-flex min-h-touch min-w-touch items-center justify-center text-sm text-ink-600 transition-colors duration-[120ms] active:bg-surface-2">
          ← 设置
        </Link>
        <h1 className="text-base font-semibold text-ink-900">
          隐私与授权
          <PlaceholderBadge />
        </h1>
        <Link href="/" className="inline-flex min-h-touch min-w-touch items-center justify-center text-sm text-ink-600 transition-colors duration-[120ms] active:bg-surface-2">
          首页
        </Link>
      </header>

      {error ? <StateBlock kind="degraded" text={error} /> : null}
      {notice ? (
        <p className="rounded-card border border-good-700/40 bg-good-50 p-3 text-sm text-good-700">{notice}</p>
      ) : null}
      {!data && !error ? (
        <div className="space-y-2" aria-busy="true">
          <div className="h-24 animate-pulse rounded-card bg-surface-2" />
          <div className="h-16 animate-pulse rounded-card bg-surface-2" />
        </div>
      ) : null}

      {data ? (
        <>
          <section className="rounded-card border border-line bg-surface p-4">
            <h2 className="text-heading text-ink-900">逐项授权</h2>
            <ul className="mt-2 space-y-2">
              {data.consents.map((item) => (
                <li key={item.key} className="rounded-card border border-line p-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-sm text-ink-900">{item.label}</p>
                      <p className="mt-1 text-meta text-ink-600">{item.purpose}</p>
                    </div>
                    <button
                      type="button"
                      disabled={item.core}
                      onClick={() => void toggle(item)}
                      className={`min-h-touch shrink-0 rounded-control border px-2 text-meta ${
                        item.core
                          ? 'border-line text-ink-600'
                          : item.granted
                            ? 'border-good-700 text-good-700'
                            : 'border-line-strong text-ink-600'
                      } transition-colors duration-[120ms] active:bg-surface-2`}
                    >
                      {item.core ? '必需，不可关' : item.granted ? '已授权' : '已撤回'}
                    </button>
                  </div>
                  {!item.granted ? (
                    <p className="mt-1 text-meta text-watch-700">{item.effect}</p>
                  ) : null}
                </li>
              ))}
            </ul>
            <p className="mt-2 text-meta text-ink-600">
              家人共享链接：{data.shareLinks.active ? '生效中' : '未启用或已失效'}（当前 {data.shareLinks.count} 条）。
            </p>
          </section>

          <section className="rounded-card border border-line bg-surface p-4">
            <h2 className="text-heading text-ink-900">数据导出</h2>
            <p className="mt-1 text-meta text-ink-600">范围：{data.exportScope}</p>
            <p className="mt-1 text-meta text-ink-600">
              当前含 {data.counts.messages} 条对话消息、{data.counts.handoffs} 张人工服务单、{data.counts.segments} 段设备记录。
            </p>
            <a
              href="/api/privacy/export"
              className="mt-2 inline-flex min-h-touch items-center rounded-control border border-line-strong px-3 text-sm transition-colors duration-[120ms] active:bg-surface-2"
            >
              导出 JSON
            </a>
          </section>

          <section className="rounded-card border border-action-700/40 bg-action-50 p-4">
            <h2 className="text-heading text-action-700">注销与删除</h2>
            <p className="mt-1 text-meta text-action-700">范围：{data.deleteScope}</p>
            {/* 整行 label 作为可点区，保证 ≥44pt；小方块只负责视觉 */}
            <label className="mt-2 flex min-h-touch items-start gap-2 text-meta text-action-700">
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(e) => setConfirmed(e.target.checked)}
                className="mt-0.5 h-4 w-4"
              />
              我知道删除后不可恢复，确认删除本机账号数据。
            </label>
            <button
              type="button"
              disabled={!confirmed || deleting}
              onClick={() => void removeAll()}
              className="mt-2 min-h-touch w-full rounded-control bg-action-700 px-3 text-sm text-white disabled:opacity-40 transition-colors duration-[120ms] active:opacity-80"
            >
              {deleting ? '删除中…' : '注销并删除数据'}
            </button>
            <p className="mt-2 text-meta text-action-700">
              删除立即生效，不做回收站；设备原始分段、派生夜指标与设备绑定会一并删除，仅保留一条不含健康数据的注销留痕。
            </p>
          </section>
        </>
      ) : null}

      <p className="text-meta text-ink-600">
        授权撤回立即生效；安全类提示与声明不会因撤回而关闭。
      </p>
    </main>
  )
}
