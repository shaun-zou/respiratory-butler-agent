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
    <main className="mx-auto flex min-h-screen max-w-md flex-col gap-4 px-4 py-6">
      <header className="flex items-center justify-between">
        <Link href="/settings/profile" className="text-sm text-slate-500">
          ← 设置
        </Link>
        <h1 className="text-base font-semibold text-slate-900">
          隐私与授权
          <PlaceholderBadge />
        </h1>
        <Link href="/" className="text-sm text-slate-500">
          首页
        </Link>
      </header>

      {error ? <StateBlock kind="degraded" text={error} /> : null}
      {notice ? (
        <p className="rounded border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>
      ) : null}
      {!data && !error ? (
        <div className="space-y-2" aria-busy="true">
          <div className="h-24 animate-pulse rounded-xl bg-slate-100" />
          <div className="h-16 animate-pulse rounded-xl bg-slate-100" />
        </div>
      ) : null}

      {data ? (
        <>
          <section className="rounded-xl border border-slate-200 bg-white p-4">
            <h2 className="text-sm font-medium text-slate-500">逐项授权</h2>
            <ul className="mt-2 space-y-2">
              {data.consents.map((item) => (
                <li key={item.key} className="rounded border border-slate-200 p-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-sm text-slate-900">{item.label}</p>
                      <p className="mt-1 text-[12px] text-slate-500">{item.purpose}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void toggle(item)}
                      className={`min-h-[36px] shrink-0 rounded border px-2 text-[12px] ${
                        item.granted ? 'border-emerald-300 text-emerald-800' : 'border-slate-300 text-slate-500'
                      }`}
                    >
                      {item.granted ? '已授权' : '已撤回'}
                    </button>
                  </div>
                  {!item.granted ? (
                    <p className="mt-1 text-[12px] text-amber-800">{item.effect}</p>
                  ) : null}
                </li>
              ))}
            </ul>
            <p className="mt-2 text-[12px] text-slate-400">
              家人共享链接：{data.shareLinks.active ? '生效中' : '未启用或已失效'}（当前 {data.shareLinks.count} 条）。
            </p>
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-4">
            <h2 className="text-sm font-medium text-slate-500">数据导出</h2>
            <p className="mt-1 text-[12px] text-slate-600">范围：{data.exportScope}</p>
            <p className="mt-1 text-[12px] text-slate-400">
              当前含 {data.counts.messages} 条会话消息、{data.counts.handoffs} 张工单、{data.counts.segments} 段遥测。
            </p>
            <a
              href="/api/privacy/export"
              className="mt-2 inline-flex min-h-[44px] items-center rounded border border-slate-300 px-3 text-sm"
            >
              导出 JSON
            </a>
          </section>

          <section className="rounded-xl border border-red-200 bg-red-50 p-4">
            <h2 className="text-sm font-medium text-red-800">注销与删除</h2>
            <p className="mt-1 text-[12px] text-red-700">范围：{data.deleteScope}</p>
            <label className="mt-2 flex items-start gap-2 text-[12px] text-red-800">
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
              className="mt-2 min-h-[44px] w-full rounded bg-red-600 px-3 text-sm text-white disabled:opacity-40"
            >
              {deleting ? '删除中…' : '注销并删除数据'}
            </button>
            <p className="mt-2 text-[12px] text-red-700">
              设备原始分段与设备绑定需服务侧同步注销，本机 MVP 暂留，已登记待拍板。
            </p>
          </section>
        </>
      ) : null}

      <p className="text-[12px] text-slate-400">
        授权撤回立即生效；安全类提示与声明不会因撤回而关闭。
      </p>
    </main>
  )
}
