'use client'

import Link from 'next/link'
import { StateBlock } from '@/components/cards'

/**
 * 复诊材料页错误边界（PG-15）。
 *
 * 渲染期异常（例如预览数据缺 sections）不应白屏；给出重试与返回两个出口，
 * 并保留转人工兜底。
 */
export default function VisitPackError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-3 px-4 py-6">
      <StateBlock
        kind="error"
        title="材料页出错了"
        text="这次没能把材料展示出来，可以重试，或先返回首页。"
        action={{ label: '重试', onClick: () => reset() }}
        secondaryAction={{ label: '返回首页', href: '/' }}
      />
      <Link href="/handoff" className="min-h-touch text-sm text-ink-600 underline transition-colors duration-[120ms] active:bg-surface-2">
        转人工服务
      </Link>
    </main>
  )
}
