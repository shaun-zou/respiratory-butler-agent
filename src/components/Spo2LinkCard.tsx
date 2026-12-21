/**
 * M2-1 FE-02 血氧联动置顶卡（PRD AR-09；无障碍 AC-20a，缺失沉默 AC-12）。
 *
 * 验收编号追溯见 docs/m2/fe-02-ac-trace.md：本卡属 M2-1 血氧联动，
 * 与 PB-3 无设备最小支持无关，不借其验收编号。
 *
 * 只做站内强标记：不新增推送通道、不发埋点（事件与落库都在 BE-02 的接口侧）。
 * 位置在晨间摘要首屏最上方，但保持小体量与 1 句事实 + 唯一转人工出口，不抢「指标 / 结论 / 建议」主线；
 * 320 宽与 1.5 倍字号靠 flex-wrap / break-words / min-w-0 自适应，不横向溢出；
 * 可点元素沿用 min-h-touch（≥44pt），焦点态交给全局 :focus-visible（AC-20a）。
 */

import Link from 'next/link'
import { Disclaimer } from '@/components/Disclaimer'
import type { Spo2LinkCardView } from '@/lib/reports/spo2-link-view'

export function Spo2LinkCard({ view }: { view: Spo2LinkCardView }) {
  return (
    <section
      aria-label={view.title}
      className="rounded-card border border-action-700/40 bg-action-50 p-3"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span className="rounded-full border border-action-700/40 bg-surface px-2 py-0.5 text-meta font-medium text-action-700">
          {view.label}
        </span>
        <span className="text-meta text-ink-600">{view.note}</span>
      </div>

      <p className="mt-2 break-words text-sm text-ink-900">{view.headline}</p>

      <div className="mt-1">
        <Disclaimer text={view.disclaimer} />
      </div>

      <div className="mt-2 flex flex-wrap gap-2">
        {view.exits.map((exit) => (
          <Link
            key={exit.label}
            href={exit.href}
            className="inline-flex min-h-touch items-center rounded-control border border-action-700 bg-surface px-3 text-sm text-action-700 transition-colors duration-[120ms] active:bg-action-50"
          >
            {exit.label}
          </Link>
        ))}
      </div>
    </section>
  )
}
