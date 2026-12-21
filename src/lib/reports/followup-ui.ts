/**
 * 报告内追问下钻的界面共用逻辑（M2-2 FE-06；FR-RPT-08 / M2 范围 S4）。
 *
 * 只放纯函数与类型：不读写 DOM、不发请求、不碰数据库，
 * 由 `src/components/ReportFollowup.tsx`（容器）与组件测试共用，保证「界面怎么算」与「测试断言」同一口径。
 *
 * 契约来源：`docs/m2/be-06-followup-drilldown.md` §2 / §3。
 * - 请求侧只传接口接受的字段：`followupId`、`question`、`sessionId`、`anchorReport`，
 *   以及由 `anchor`（`metric` / `nightDate`，即 `anchor.path` 里的指标）解析出的锚点；
 *   `anchor.path` 本身用于「回到原指标」链接，接口并不接收该字段（BE-06 契约未定义 `anchor.path` 入参）。
 * - 候选卡一律使用接口返回的 `{ label, action, path }`：`action` 原样回填，不自造动作类型；
 *   `path` 仅作为前端未实现该 action 时的兜底跳转。
 * - 单屏候选卡 ≤2 张（`CANDIDATES_PER_SCREEN`），回答首段 ≤120 字（`ANSWER_LEAD_MAX`）；
 *   安全短路（L0 / SA-6）的回答不截断。
 *
 * 验收追溯见 docs/m2/fe-06-ac-trace.md。
 */

/** 回答首段上限（字）；安全短路的回答不参与截断 */
export const ANSWER_LEAD_MAX = 120

/** 单屏最多展示的候选动作卡数量 */
export const CANDIDATES_PER_SCREEN = 2

/** 会话标识在浏览器端的存储键：刷新/重试沿用同一会话，避免轮数被重复推进 */
export const FOLLOWUP_SESSION_STORAGE_KEY = 'fe06.followup.session'

/** 追问轮次幂等键前缀，与 BE-06 的 `fu-` 口径区分（客户端显式生成的键） */
const CLIENT_FOLLOWUP_PREFIX = 'fu-fe-'

export type AnchorReportType = 'morning' | 'weekly'

/** 接口返回的锚点（只取界面需要的字段；其余字段忽略，不做猜测） */
export interface FollowupAnchorView {
  reportType: AnchorReportType
  metric: string | null
  nightDate: string | null
  kbId: string | null
  /** 回到原指标的页面路径（BE-06 契约字段，用于链接而非入参） */
  path: string
  anchorId: string | null
}

/** 接口返回的候选动作卡（FE-06 契约字段，原样使用） */
export interface FollowupCandidateView {
  label: string
  action: string
  path: string
}

export interface FollowupAnswerView {
  text: string
  tier: string
  disclaimers: string[]
  exits: string[]
  requiresHandoff: boolean
  shortCircuited: boolean
  postCheckPassed: boolean
}

/**
 * 追问响应的界面视图：只声明会渲染的字段。
 * `population` / `comparison` 不取——周报位不展示人群分位（只显示服务端文案）。
 */
export interface FollowupResultView {
  followupId: string
  duplicate: boolean
  unresolvedRounds: number
  anchorReport: AnchorReportType
  anchor: FollowupAnchorView | null
  answer: FollowupAnswerView | null
  evidence: { noHit: boolean; note: string | null } | null
  outOfReport: { routed: boolean; path: string; reason: string } | null
  candidates: FollowupCandidateView[]
  stale: { requestedNight: string | null; latestNight: string | null; note: string } | null
  tracking: {
    written: number
    skipped: number
    backfilled: number
    followupAction: string | null
  }
}

/** 错误态视图：每个分支都必须给可恢复出口，且不携带任何回答文本 */
export interface FollowupErrorView {
  /** 错误归类，便于测试与埋点核对（不展示给用户） */
  kind: 'invalid' | 'forbidden' | 'not_found' | 'server' | 'network' | 'slow' | 'unknown'
  title: string
  text: string
  /** 重试按钮文案；null 表示该错误重试无意义 */
  retryLabel: string | null
  secondary: { label: string; href: string }
}

const METRIC_KEYS = ['usage', 'ahi', 'leak'] as const
type MetricKey = (typeof METRIC_KEYS)[number]

function isMetricKey(value: string | null | undefined): value is MetricKey {
  return value !== undefined && value !== null && (METRIC_KEYS as readonly string[]).includes(value)
}

/** 规范化问题：去首尾空白、压缩内部空白、小写，用于派生稳定的轮次键 */
export function normalizeQuestion(question: string): string {
  return question.replace(/\s+/g, ' ').trim().toLowerCase()
}

/**
 * 客户端追问幂等键：同一会话 + 同一报告位 + 同一问题 → 同一键。
 * 因此「重试 / 重新提交 / 刷新后再问同一句」都会被服务端判为重放（`duplicate=true`），
 * 未解决轮数不重复累计（BE-06 §4.2 / P1-1）。
 */
export function deriveClientFollowupId(input: {
  sessionId: string
  anchorReport: AnchorReportType
  question: string
}): string {
  const seed = [input.sessionId, input.anchorReport, normalizeQuestion(input.question)].join('|')
  // FNV-1a 32 位：纯函数、跨进程稳定，与 BE-06 派生算法同族但不共用前缀，避免与服务端派生值混淆
  let hash = 0x811c9dc5
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return `${CLIENT_FOLLOWUP_PREFIX}${hash.toString(16).padStart(8, '0')}`
}

/** 浏览器会话标识：同一标签页刷新后沿用，避免同轮追问被当成新会话 */
export function resolveFollowupSessionId(storage?: Storage): string {
  const fallback = 's-local'
  if (!storage) return fallback
  try {
    const existing = storage.getItem(FOLLOWUP_SESSION_STORAGE_KEY)
    if (existing) return existing
    const created = `s-web-${Math.random().toString(36).slice(2, 10)}`
    storage.setItem(FOLLOWUP_SESSION_STORAGE_KEY, created)
    return created
  } catch {
    // 隐私模式 / 存储被禁：退回固定会话，不阻断追问
    return fallback
  }
}

/** 从 `anchor.path`（如 `/reports/metric?m=ahi`）解析指标，作为 anchor.metric 缺失时的兜底 */
export function metricFromAnchorPath(path: string | null | undefined): MetricKey | null {
  if (!path) return null
  const matched = /[?&]m=([a-z_]+)/.exec(path)
  const metric = matched?.[1] ?? null
  return isMetricKey(metric) ? metric : null
}

/**
 * 追问请求里的锚点字段（接口接受的只有 `metric` / `night`）。
 * 取接口返回的 `anchor.metric` / `anchor.nightDate`，指标缺失时回退解析 `anchor.path`。
 */
export function anchorRequestFields(anchor: FollowupAnchorView | null): {
  metric?: MetricKey
  night?: string
} {
  if (!anchor) return {}
  const metric = isMetricKey(anchor.metric) ? anchor.metric : metricFromAnchorPath(anchor.path)
  const fields: { metric?: MetricKey; night?: string } = {}
  if (metric) fields.metric = metric
  if (anchor.nightDate && /^\d{4}-\d{2}-\d{2}$/.test(anchor.nightDate)) fields.night = anchor.nightDate
  return fields
}

/** 新问题请求体：`followupId` + `question` + 锚点；不带 `action`（BE-06 拒绝 question 与 action 同时出现） */
export function buildQuestionRequest(input: {
  sessionId: string
  followupId: string
  question: string
  anchorReport: AnchorReportType
  anchor: FollowupAnchorView | null
}): Record<string, unknown> {
  return {
    sessionId: input.sessionId,
    followupId: input.followupId,
    question: input.question.trim(),
    anchorReport: input.anchorReport,
    ...anchorRequestFields(input.anchor),
  }
}

/** 候选动作回填请求体：只传 `followupId` + `action`，`action` 原样来自接口候选卡 */
export function buildActionRequest(input: {
  sessionId: string
  followupId: string
  action: string
}): Record<string, unknown> {
  return { sessionId: input.sessionId, followupId: input.followupId, action: input.action }
}

/**
 * 把一段文字压到 `max` 字以内：
 * - 优先在标点处断开，避免把数字或术语切成两半；
 * - 截断时补省略号，长度仍不超过上限。
 */
export function splitAnswer(
  text: string,
  options: { max?: number; keepWhole?: boolean } = {},
): { lead: string; rest: string } {
  const max = options.max ?? ANSWER_LEAD_MAX
  const normalized = text.trim()
  if (options.keepWhole || normalized.length <= max) return { lead: normalized, rest: '' }

  const head = normalized.slice(0, max - 1)
  const boundary = Math.max(head.lastIndexOf('。'), head.lastIndexOf('；'), head.lastIndexOf('，'))
  const cut = boundary >= 20 ? boundary + 1 : head.length
  return { lead: `${normalized.slice(0, cut)}…`, rest: normalized.slice(cut) }
}

/** 声明注入顺序（与 `guard/disclaimers.injectDisclaimers` 一致）：用于把正文与声明分开 */
const PRE_DISCLAIMER_ORDER = ['SA-6', 'SA-1'] as const
const POST_DISCLAIMER_ORDER = ['SA-4', 'SA-2', 'SA-5', 'SA-3'] as const

/**
 * 回答的段落切分：正文首段 ≤120 字，声明（SA-6 / SA-1 / SA-4 / SA-2 / SA-5 / SA-3）不折叠、不截断。
 *
 * 接口返回的 `answer.text` 由 `injectDisclaimers` 拼成：前置声明 + 正文 + 后置声明，各占一行。
 * 按 `answer.disclaimers` 的编号数量把首尾行识别为声明，避免把「以上数据来自你的设备记录…」
 * 这类带变量的 SA-2 当成正文截掉。
 */
export interface AnswerParts {
  /** 前置声明（SA-6 置顶、SA-1 独立一行），始终展示 */
  before: string[]
  /** 正文首段（≤120 字；安全短路时不截断） */
  lead: string
  /** 正文其余内容，按需展开 */
  rest: string
  /** 后置声明（SA-3 固定最后一段），始终展示 */
  after: string[]
  canExpand: boolean
}

export function answerParts(answer: FollowupAnswerView, max = ANSWER_LEAD_MAX): AnswerParts {
  const text = answer.text.trim()
  // 安全短路（L0 / SA-6）：整段保留，不拆分也不截断（安全首句不得缩短）
  if (answer.shortCircuited) {
    return { before: [], lead: text, rest: '', after: [], canExpand: false }
  }

  const lines = text.split('\n').map((line) => line.trim()).filter((line) => line.length > 0)
  const ids = new Set(answer.disclaimers)
  const preCount = PRE_DISCLAIMER_ORDER.filter((id) => ids.has(id)).length
  const postCount = POST_DISCLAIMER_ORDER.filter((id) => ids.has(id)).length
  const before = preCount > 0 ? lines.slice(0, preCount) : []
  const after = postCount > 0 ? lines.slice(Math.max(preCount, lines.length - postCount)) : []
  const bodyLines = lines.slice(preCount, lines.length - postCount)
  const body = bodyLines.join('\n')
  const breakAt = body.indexOf('\n')
  const firstParagraph = breakAt >= 0 ? body.slice(0, breakAt) : body
  const tailParagraphs = breakAt >= 0 ? body.slice(breakAt + 1) : ''
  const { lead, rest } = splitAnswer(firstParagraph, { max })
  const restText = [rest, tailParagraphs].filter((part) => part.length > 0).join('\n')
  return { before, lead, rest: restText, after, canExpand: restText.length > 0 }
}

/** 候选卡分屏：单屏 ≤2 张，可前后翻页；只切分展示，不改变候选总数 */
export function candidateScreen(
  candidates: FollowupCandidateView[],
  page: number,
): {
  items: FollowupCandidateView[]
  page: number
  pageCount: number
  hasPrev: boolean
  hasMore: boolean
} {
  const pageCount = Math.max(1, Math.ceil(candidates.length / CANDIDATES_PER_SCREEN))
  const safePage = Math.min(Math.max(0, Math.trunc(page)), pageCount - 1)
  const start = safePage * CANDIDATES_PER_SCREEN
  return {
    items: candidates.slice(start, start + CANDIDATES_PER_SCREEN),
    page: safePage,
    pageCount,
    hasPrev: safePage > 0,
    hasMore: safePage < pageCount - 1,
  }
}

/**
 * 重试按钮是否可用（M2-2 收口 P2-1）。
 *
 * 重试只针对「本次失败请求」：空白提交没有产生请求，不能拿上一轮的问题顶替重发。
 * 因此必须同时满足「错误文案允许重试」与「存在待重试请求」。
 */
export function retryAvailable(
  error: FollowupErrorView | null,
  pending: { followupId: string } | null,
): boolean {
  return Boolean(error?.retryLabel && pending)
}

/**
 * 候选动作的落点：`href` 一律取接口给的 `candidate.path`（前端不实现某个 action 时的兜底跳转），
 * `label` 只是把动作说明白，不改写动作类型。
 */
export function candidateActionLink(candidate: FollowupCandidateView): { label: string; href: string } {
  if (candidate.action === 'view_trend') return { label: '回到周报图表', href: candidate.path }
  if (candidate.action === 'handoff') return { label: '去转人工', href: candidate.path }
  if (candidate.action === 'save_to_visit') return { label: '去复诊问题清单', href: candidate.path }
  return { label: '继续', href: candidate.path }
}

/**
 * 「回到原指标」链接：只在回答本身指向报告数据时出现。
 * 越界 / 高危的锚点指向对话或转人工，由出口承担，不再冒充「原指标」。
 */
export function anchorLink(result: FollowupResultView): { label: string; href: string } | null {
  if (!result.anchor) return null
  if (result.outOfReport?.reason === 'urgent_short_circuit') return null
  if (result.outOfReport?.reason === 'boundary_intercepted') return null
  if (result.outOfReport?.reason === 'out_of_report_scope') return null
  if (result.answer === null) return null
  const label = result.anchor.metric ? '回到原指标' : result.anchor.anchorId === 'comparison-card' ? '回周报看自身历史' : '看这项依据'
  return { label, href: result.anchor.path }
}

/** 越界 / 超出范围时的统一出口（路径来自接口，不自造） */
export function outOfReportLink(
  result: FollowupResultView,
): { label: string; href: string } | null {
  if (!result.outOfReport) return null
  return {
    label: result.outOfReport.reason === 'urgent_short_circuit' ? '转人工' : '去对话继续问',
    href: result.outOfReport.path,
  }
}

/**
 * HTTP / 网络错误 → 可恢复的错误视图。
 * 取数失败一律不产出回答文本：界面只给错误说明与出口，绝不伪造回答（AC-21 准确口径）。
 */
export function followupErrorView(input: {
  status?: number | null
  reason?: string | null
  slow?: boolean
  network?: boolean
}): FollowupErrorView {
  const report = { label: '回到周报', href: '/reports' }
  if (input.slow) {
    return {
      kind: 'slow',
      title: '网络有点慢',
      text: '已停止等待这次追问。可以重试，或先回周报。',
      retryLabel: '重试',
      secondary: report,
    }
  }
  if (input.network) {
    return {
      kind: 'network',
      title: '网络没连上',
      text: '这次追问没有发出去，也没有生成回答。可以重试，或先回周报。',
      retryLabel: '重试',
      secondary: report,
    }
  }
  if (input.status === 400) {
    const blank = input.reason === 'invalid_question'
    return {
      kind: 'invalid',
      title: '这次没有提交成功',
      text: blank
        ? '问题不能是空白。改一下再提交，这一轮不会被计入未解决轮数。'
        : '请求没有通过校验。改一下问题再提交，这一轮不会被计入未解决轮数。',
      retryLabel: '重新提交',
      secondary: report,
    }
  }
  if (input.status === 403) {
    return {
      kind: 'forbidden',
      title: '这台设备不在当前账号下',
      text: '报告只对设备的归属人开放，所以我不能读这份数据。可以回周报看自己的报告，或转人工核对设备归属。',
      retryLabel: null,
      secondary: { label: '转人工核对', href: '/handoff' },
    }
  }
  if (input.status === 404) {
    const lostRound = input.reason === 'followup_not_found'
    return {
      kind: 'not_found',
      title: lostRound ? '这一轮追问已经不在了' : '没找到这台设备',
      text: lostRound
        ? '动作没能记到那一轮追问上。重新问一次，再从建议里选下一步。'
        : '设备没有登记，读不到这份报告。可以回周报看自己的报告，或转人工核对设备。',
      retryLabel: lostRound ? null : '重试',
      secondary: report,
    }
  }
  if (input.status !== undefined && input.status !== null && input.status >= 500) {
    return {
      kind: 'server',
      title: '这次没读出报告数据',
      text: '追问的回答要读取报告数据，这次读取失败了。我不会在没有数据时编一个回答。可以重试，或去对话里问。',
      retryLabel: '重试',
      secondary: { label: '去对话', href: '/chat' },
    }
  }
  return {
    kind: 'unknown',
    title: '这次追问没有完成',
    text: '没有拿到回答。可以重试，或先回周报。',
    retryLabel: '重试',
    secondary: report,
  }
}
