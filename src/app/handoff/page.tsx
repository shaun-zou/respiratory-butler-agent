'use client'

import { useState } from 'react'
import Link from 'next/link'
import { disclaimerText } from '@/lib/guard/disclaimers'
import { Disclaimer } from '@/components/Disclaimer'
import { PlaceholderBadge } from '@/components/PlaceholderBadge'

interface Draft {
  id: string
  topic: string
  priority: 'urgent' | 'high' | 'normal'
  status: string
  mergedCount: number
}

export default function HandoffPage() {
  const [drafts, setDrafts] = useState<Draft[]>([])
  const [submitted, setSubmitted] = useState(false)

  function createDraft(topic: string) {
    setDrafts((d) => [
      ...d,
      { id: `t-${d.length + 1}`, topic, priority: 'normal', status: 'pending_confirm', mergedCount: 1 },
    ])
    setSubmitted(false)
  }

  function confirm(id: string) {
    setDrafts((d) => d.map((x) => (x.id === id ? { ...x, status: 'submitted' } : x)))
    setSubmitted(true)
  }

  function cancel(id: string) {
    setDrafts((d) => d.map((x) => (x.id === id ? { ...x, status: 'cancelled' } : x)))
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col gap-4 px-4 py-6">
      <header className="flex items-center justify-between">
        <Link href="/" className="text-sm text-slate-500">
          ← 首页
        </Link>
        <h1 className="text-base font-semibold">
          转人工
          <PlaceholderBadge />
        </h1>
        <span className="w-10" />
      </header>

      <Disclaimer text={disclaimerText('SA-5')} />

      <p className="text-sm text-slate-600">
        工单草稿由助手预填，<strong>提交必须由你确认</strong>。草稿 24 小时未确认自动失效。
      </p>

      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => createDraft('漏气问题')}
          className="min-h-[44px] rounded border border-slate-300 px-3 text-sm"
        >
          新建：漏气问题
        </button>
        <button
          type="button"
          onClick={() => createDraft('设备故障')}
          className="min-h-[44px] rounded border border-slate-300 px-3 text-sm"
        >
          新建：设备故障
        </button>
      </div>

      {drafts.length === 0 ? (
        <p className="text-sm text-slate-400">暂无工单草稿。</p>
      ) : (
        <ul className="space-y-2">
          {drafts.map((d) => (
            <li key={d.id} className="rounded-lg border border-slate-200 bg-white p-3">
              <p className="text-sm font-medium">
                {d.topic}
                <span className="ml-2 text-[12px] text-slate-400">
                  {d.priority} · {d.status}
                </span>
              </p>
              {d.status === 'pending_confirm' ? (
                <div className="mt-2 flex gap-2">
                  <button
                    type="button"
                    autoFocus
                    onClick={() => cancel(d.id)}
                    className="min-h-[44px] rounded border border-slate-300 px-3 text-sm"
                  >
                    不用
                  </button>
                  <button
                    type="button"
                    onClick={() => confirm(d.id)}
                    className="min-h-[44px] rounded bg-slate-900 px-3 text-sm text-white"
                  >
                    确认提交
                  </button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      {submitted ? (
        <p className="rounded border border-slate-200 bg-slate-50 p-3 text-sm text-slate-600">
          已提交。排队超过 10 分钟会给你留言入口；同一议题 7 天内合并为同一工单。
        </p>
      ) : null}
    </main>
  )
}
