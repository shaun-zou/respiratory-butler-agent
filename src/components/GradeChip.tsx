import { GRADE_LABEL, type ConclusionGrade } from '@/lib/types'

/**
 * 三档结论标签（UI-1，设计规范 §7.3/§8.4）。
 *
 * 颜色只作辅助：必须同时有图标（✓ / ! / →）与文字，灰度下仍可区分。
 * 文字默认取规则引擎既有 GRADE_LABEL（良好 / 需关注 / 需行动），不改话术；
 * Q1 裁决「建议处理」后再统一替换。
 */
const ICON: Record<ConclusionGrade, string> = {
  GOOD: '✓',
  WATCH: '!',
  ACTION: '→',
}

const TONE: Record<ConclusionGrade, string> = {
  GOOD: 'border-good-700/40 bg-good-50 text-good-700',
  WATCH: 'border-watch-700/40 bg-watch-50 text-watch-700',
  ACTION: 'border-action-700/40 bg-action-50 text-action-700',
}

export function GradeChip({
  grade,
  label,
}: {
  grade: ConclusionGrade
  /** 展示词由规则引擎给出；不传则用 GRADE_LABEL，禁止前端另拼 */
  label?: string | null
}) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-meta font-medium ${TONE[grade]}`}
    >
      <span aria-hidden="true">{ICON[grade]}</span>
      <span>{label ?? GRADE_LABEL[grade]}</span>
    </span>
  )
}
