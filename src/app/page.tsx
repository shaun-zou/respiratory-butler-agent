'use client'

import { Suspense, useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { SummaryCard, StateBlock, Section } from '@/components/cards'
import { Icon } from '@/components/Icon'
import { disclaimerText } from '@/lib/guard/disclaimers'
import { missingMetricText, type MorningBranch } from '@/lib/scenarios/aa4-morning'
import { Disclaimer } from '@/components/Disclaimer'
import { PlaceholderBadge } from '@/components/PlaceholderBadge'
import { fetchJson, isSlowLoad } from '@/lib/ui/fetch'
import {
  baselineLabel,
  compactMetricValue,
  fetchBaselines,
  METRIC_UNIT_LABEL,
  type BaselineMap,
} from '@/lib/reports/baseline-client'
import { READINESS_STORAGE_KEY, parseReadiness, readinessView } from '@/lib/prep/readiness'
import { useCohortBootstrap } from '@/components/CohortBootstrap'
import { resolveHomeEntry, readChoiceCookie, writeChoiceCookie } from '@/lib/setup/first-run'
import { persistCohortChoice } from '@/lib/setup/cohort-client'
import { DEMO_LAPSE_SESSION_ID } from '@/lib/setup/demo-lapse'
import { QUICK_ASKS } from '@/lib/chat/quick-asks'
import { isMinimalMode } from '@/lib/rules/night-window'
import {
  PB3_CHAT_HREF,
  PB3_QUICK_ASK_HREF,
  PB3_QUICK_ASK_LABEL,
  homeEmptyKind,
  isNoDeviceCohort,
} from '@/lib/chat/pb3'
import type { ConclusionGrade } from '@/lib/types'

/**
 * PG-01 首页（WF-01，设计规范 §4.4/§4.6/§5.1，PRD WF-01/AC-13）。
 * 分区顺序固定：摘要 → 今晚要做的 → 你可以这样问 → 你可以做什么 → 输入框 + SA-1。
 * 页面只消费规则引擎结论，不在前端重算分档与数值（PRD「判定不交给模型」）。
 */

interface MorningReport {
  nightDate: string
  usage: string | null
  ahi: string | null
  leakP95: string | null
  quality: string | null
  grade: ConclusionGrade | null
  gradeLabel: string | null
  reasons: Array<{ code: string; field: string; detail: string }>
  sampleNights: number
  window: string
  lastUpdate: string | null
  ruleVersion: string
  branch: MorningBranch
  conclusion: string | null
  advice: string
  lines: string[]
  isPlaceholder: boolean
}

/** 5 个常用功能 + 状态文案；落点按 §4.4，未开通项不灰置、可点开说明 */
function capabilities(noDevice: boolean) {
  return [
    { href: '/readiness', label: '睡前准备', status: '3 项待完成' },
    { href: '/using', label: '实时监测', status: '设备运行中' },
    { href: '/reports/morning', label: '昨夜报告', status: '看昨夜摘要' },
    // PB-3 未就诊用户不出现「复诊」字样
    { href: '/reports/visit-pack', label: '长期管理', status: noDevice ? '就诊材料' : '复诊材料' },
    { href: '/capabilities', label: '生活方式', status: '暂未开放' },
  ] as const
}

/**
 * 今晚要做的 ≤3 条，按「安全 > 时间紧 > 依从」排序（§5.1.2）
 */
const TODOS = [
  { label: '睡前就绪清单', detail: '3 项待完成', action: '去完成', href: '/readiness' },
  { label: '面罩贴合检查', detail: '戴上前后各一次', action: '看步骤', href: '/prewear' },
  { label: '23:30 后免打扰', detail: '已开启', action: '查看', href: '/messages' },
] as const

interface ChurnState {
  signal: string | null
  detail: string | null
  suppressed: boolean
  skipped?: boolean
  skipReason?: string | null
  care: { text: string; options: string[] } | null
  ticket: { id: string } | null
}

function HomeInner() {
  const params = useSearchParams()
  const bootstrap = useCohortBootstrap()
  /** 演示环境用 cookie 持久化首次选择；生产应落 users.cohort + 设备绑定 */
  const [choice, setChoice] = useState<string | null>(bootstrap.cookie)
  /** 演示强制首次开通：?firstRun=1 且服务端允许 DEMO_FIRST_RUN 时忽略 cookie/设备绑定 */
  const forceFirstRun = params.get('firstRun') === '1' && bootstrap.demoFirstRun
  /** 演示流失预警：?demo=lapse 仅非生产生效，生产忽略 */
  const demoLapse = params.get('demo') === 'lapse' && bootstrap.demoLapse
  /** 优先级：显式参数 > cookie > 设备绑定 > 默认 PB-2；演示强制入口最优先 */
  const entry = resolveHomeEntry({
    param: params.get('cohort'),
    cookie: choice,
    persistedCohort: bootstrap.persistedCohort,
    deviceBound: bootstrap.deviceBound,
    deviceAgeDays: bootstrap.deviceAgeDays,
    demoLapse,
    forceFirstRun,
  })
  const cohort = entry.cohort
  /** PB-3 = 无设备关注者：不取数、不显示「昨夜未使用」、不参与流失扫描（EX-01） */
  const noDevice = isNoDeviceCohort(cohort)
  const [report, setReport] = useState<MorningReport | null>(null)
  /** 三指标基线对照：只读既有指标接口，失败时隐藏对照行，不影响摘要卡 */
  const [baselines, setBaselines] = useState<BaselineMap>({})
  const [error, setError] = useState<string | null>(null)
  const [churn, setChurn] = useState<ChurnState | null>(null)
  const [greeting, setGreeting] = useState('你好')
  const [dateLabel, setDateLabel] = useState('')
  const [draft, setDraft] = useState('')
  /** 夜间入口只在夜间时段出现；首屏按白天处理，挂载后按本机时间校正 */
  const [nightNow, setNightNow] = useState(false)

  useEffect(() => {
    setNightNow(isMinimalMode(new Date()))
  }, [])
  /** 睡前列清单对外 3 条：能读到本地状态才显示 x/3，否则只显示「3 项待完成」（Q9） */
  const [readinessDetail, setReadinessDetail] = useState('3 项待完成')
  const router = useRouter()
  const emptyKind = homeEmptyKind({ cohort, morningEmpty: error === '昨夜未使用' })

  async function loadMorning() {
    setError(null)
    try {
      const d = await fetchJson<MorningReport & { empty?: boolean }>('/api/reports/morning')
      if (d.empty) setError('昨夜未使用')
      else setReport(d)
    } catch (e) {
      setError(isSlowLoad(e) ? '弱网' : '无法加载')
    }
  }

  useEffect(() => {
    if (!noDevice) {
      // 首次门与配对引导阶段不取数，避免无设备时误发请求
      if (entry.gate === null) {
        void loadMorning()
        fetchJson<ChurnState>(`/api/churn/scan?cohort=${cohort}${demoLapse ? '&demo=lapse' : ''}`)
          .then(async (d) => {
            // 演示流失：可重复预览，已有 demo 随访草稿就复用，不重复建单
            if (demoLapse && d.care) {
              if (d.ticket) {
                setChurn(d)
                return
              }
              try {
                const res = await fetch('/api/churn/scan?demo=lapse', {
                  method: 'POST',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({ sessionId: DEMO_LAPSE_SESSION_ID, cohort, demo: true }),
                })
                const created = (await res.json()) as ChurnState
                setChurn({ ...d, ticket: created.ticket ?? d.ticket })
                return
              } catch {
                // 草稿创建失败仍展示关切，不影响首页
              }
            }
            setChurn(d)
          })
          .catch(() => setChurn(null))
      }
    }
    // 睡前清单：读本地状态后显示 x/3，读不到时保留「3 项待完成」，不假报进度
    try {
      const raw = localStorage.getItem(READINESS_STORAGE_KEY)
      const saved = parseReadiness(raw)
      if (raw) {
        const v = readinessView(saved)
        setReadinessDetail(`${v.rowDoneCount}/${v.rowTotal}`)
      }
    } catch {
      // 本地存储不可用时维持「3 项待完成」
    }
    // 问候按当地时段切换；首帧统一「你好」，避免服务端与客户端时间不一致导致水合差异
    const now = new Date()
    const hour = now.getHours()
    setGreeting(hour < 11 ? '早上好' : hour < 18 ? '下午好' : '晚上好')
    setDateLabel(`${now.getMonth() + 1}月${now.getDate()}日 ${'日一二三四五六'[now.getDay()]}`)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noDevice, cohort, entry.gate, demoLapse])

  // 摘要卡出来后补三指标基线对照；失败只隐藏对照行（不改接口、不重算指标）
  useEffect(() => {
    if (!report) return
    let alive = true
    void fetchBaselines().then((map) => {
      if (alive) setBaselines(map)
    })
    return () => {
      alive = false
    }
  }, [report])

  // 客户端导航会复用旧 layout，返回首页时以浏览器 cookie 兜底，避免再次出现三态门
  useEffect(() => {
    const current = readChoiceCookie()
    if (current && current !== choice) setChoice(current)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /** 选「有」：cookie + users.cohort 持久化后继续配对；未完成配对前不进入 PB-3 */
  async function chooseHasDevice() {
    writeChoiceCookie('has')
    setChoice('has')
    await persistCohortChoice('has')
    router.push('/setup')
  }

  /** 选「没有」：cookie + users.cohort 持久化后进入 PB-3 首页，不显示设备待办 */
  async function chooseNoDevice() {
    writeChoiceCookie('none')
    setChoice('none')
    await persistCohortChoice('none')
    // 演示强制入口带 ?firstRun=1，选择后清掉参数以免再次弹门
    if (forceFirstRun) router.replace('/')
    else router.refresh()
  }

  function submitAsk(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const q = draft.trim()
    if (q.length === 0) return
    if (noDevice) {
      router.push(`/chat?cohort=PB-3&q=${encodeURIComponent(q)}`)
      return
    }
    router.push(`/chat?q=${encodeURIComponent(q)}`)
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-4 px-4 py-6">
      <header className="flex min-h-topbar items-center justify-between gap-2">
        <div className="min-w-0">
          <h1 className="text-title text-ink-900">
            {entry.gate === 'gate' ? '你已经有呼吸机了吗？' : `${greeting}，阿宁`}
            <PlaceholderBadge />
          </h1>
          {entry.gate === 'gate' ? (
            <p className="text-meta text-ink-600">先确认一下，我按你的情况调整首页。</p>
          ) : dateLabel ? (
            <p className="text-meta text-ink-600">{dateLabel}</p>
          ) : null}
        </div>
        <div className="flex items-center gap-1">
          <Link
            href="/messages"
            aria-label="消息中心"
            className="inline-flex min-h-touch min-w-touch items-center justify-center rounded-control text-ink-600 transition-colors duration-[120ms] active:bg-surface-2"
          >
            <Icon name="bell" />
          </Link>
          <Link
            href="/settings/profile"
            aria-label="设置"
            className="inline-flex min-h-touch min-w-touch items-center justify-center rounded-control text-ink-600 transition-colors duration-[120ms] active:bg-surface-2"
          >
            <Icon name="gear" />
          </Link>
        </div>
      </header>

      {entry.gate === 'gate' ? (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-ink-700">
            有呼吸机的话，我带你完成配对；还没有的话，先按无设备的情况陪你聊。
          </p>
          <button
            type="button"
            onClick={chooseHasDevice}
            className="min-h-touch rounded-control bg-brand-700 px-4 py-3 text-body-sm font-medium text-white transition-colors duration-[120ms] active:bg-brand-800"
          >
            有，去配对
          </button>
          <button
            type="button"
            onClick={chooseNoDevice}
            className="min-h-touch rounded-control border border-line-strong px-4 py-3 text-body-sm text-ink-700 transition-colors duration-[120ms] active:bg-surface-2"
          >
            没有，先了解
          </button>
        </div>
      ) : entry.gate === 'pairing' ? (
        <StateBlock
          kind="empty"
          text="还没有完成配对。配好设备后，我才能读到昨夜数据。"
          action={{ label: '去配对', href: '/setup' }}
        />
      ) : (
        <>
      {emptyKind === 'no_device' ? (
        <StateBlock
          kind="empty"
          text="还没有绑定设备。绑定后我才能读到昨夜数据；现在也可以先聊聊你的睡眠情况。"
          action={{ label: '去配对', href: '/setup' }}
          secondaryAction={{ label: '没有设备？先聊聊', href: PB3_CHAT_HREF }}
        />
      ) : emptyKind === 'not_used' ? (
        <StateBlock
          kind="empty"
          text="昨夜未使用。"
          action={{ label: '记录昨晚感受', href: '/disconnect' }}
          secondaryAction={{ label: '查看自查', href: '/night' }}
        />
      ) : error === '弱网' ? (
        <StateBlock
          kind="degraded"
          text="网络有点慢，等网络恢复后我再接着读。"
          action={{ label: '重试', onClick: () => void loadMorning() }}
          secondaryAction={{ label: '问问助手', href: '/chat' }}
        />
      ) : error ? (
        <StateBlock
          kind="degraded"
          text="这次没生成好，请重新描述。"
          action={{ label: '重试', onClick: () => void loadMorning() }}
          secondaryAction={{ label: '问问助手', href: '/chat' }}
        />
      ) : report ? (
        <SummaryCard
          title={`昨夜 · ${report.nightDate}`}
          isPlaceholder={report.isPlaceholder}
          metrics={[
            {
              label: '使用时长',
              value: compactMetricValue('usage', report.usage ?? missingMetricText(report.branch)),
              unit: METRIC_UNIT_LABEL.usage,
              baseline: baselineLabel('usage', baselines.usage),
            },
            {
              label: 'AHI',
              value: compactMetricValue('ahi', report.ahi ?? missingMetricText(report.branch)),
              unit: METRIC_UNIT_LABEL.ahi,
              baseline: baselineLabel('ahi', baselines.ahi),
            },
            {
              label: '漏气',
              value: compactMetricValue('leak', report.leakP95 ?? missingMetricText(report.branch)),
              unit: METRIC_UNIT_LABEL.leak,
              baseline: baselineLabel('leak', baselines.leak),
            },
          ]}
          conclusion={
            report.branch === 'normal'
              ? report.grade
                ? `${report.gradeLabel}${report.reasons.length > 0 ? '：' + report.reasons[0]!.detail : ''}`
                : '数据不完整，不出结论。'
              : report.lines.slice(1).join(' ')
          }
          primaryAction="看详情"
          onPrimary={() => router.push('/reports/morning')}
          onTrace={() => router.push('/reports/trace?scope=morning')}
          sampleNote={report.quality === 'B' ? `基于 ${report.sampleNights} 晚` : undefined}
          grade={report.grade}
          gradeLabel={report.gradeLabel}
        />
      ) : (
        /* 摘要卡骨架：静态块，300ms 内出现（§6.1/§9.4） */
        <div className="rounded-card border border-line bg-surface p-4" aria-busy="true" aria-label="正在读取昨夜数据">
          <div className="h-5 w-1/2 animate-pulse rounded-control bg-surface-2" />
          <div className="mt-3 grid grid-cols-[repeat(auto-fit,minmax(6rem,1fr))] gap-2">
            <div className="h-9 animate-pulse rounded-control bg-surface-2" />
            <div className="h-9 animate-pulse rounded-control bg-surface-2" />
            <div className="h-9 animate-pulse rounded-control bg-surface-2" />
          </div>
          <div className="mt-3 h-5 w-3/4 animate-pulse rounded-control bg-surface-2" />
        </div>
      )}

      {churn?.signal && churn.care ? (
        <Section title="最近戴得少了些" desc="只问这一次，你可以直接说哪里不舒服">
          <p>{churn.care.text}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {churn.care.options.map((option) => (
              <Link
                key={option}
                href={`/chat?q=${encodeURIComponent(option)}`}
                className="min-h-touch rounded-control border border-line-strong px-3 py-2 text-sm transition-colors duration-[120ms] active:bg-surface-2"
              >
                {option}
              </Link>
            ))}
            <Link
              href={
                churn.ticket
                  ? `/handoff?sessionId=${demoLapse ? DEMO_LAPSE_SESSION_ID : 's-local'}`
                  : '/handoff'
              }
              className="min-h-touch rounded-control border border-line-strong px-3 py-2 text-sm text-ink-600 transition-colors duration-[120ms] active:bg-surface-2"
            >
              找人工同事
            </Link>
          </div>
          <p className="mt-1 text-meta text-ink-600">
            {churn.ticket
              ? `人工随访单 ${churn.ticket.id} 等你确认。`
              : '会同时生成一张人工随访单，提交前需要你确认。'}
          </p>
        </Section>
      ) : null}

      {entry.showTodos ? (
        <Section title="今晚要做的" desc="按安全和时间排序，最多 3 件">
          <ul className="space-y-2">
            {TODOS.map((todo) => (
              <li
                key={todo.label}
                className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2 last:border-0"
              >
                <span>
                  <span className="text-sm text-ink-900">{todo.label}</span>
                  <span className="ml-2 text-meta text-ink-600">
                    {todo.label === '睡前就绪清单' ? readinessDetail : todo.detail}
                  </span>
                </span>
                <Link
                  href={todo.href}
                  className="min-h-touch rounded-control border border-line-strong px-3 py-2 text-sm text-ink-700 transition-colors duration-[120ms] active:bg-surface-2"
                >
                  {todo.action}
                </Link>
              </li>
            ))}
          </ul>
          <div className="mt-2 flex flex-wrap gap-2">
            {/* 白天不出现夜间入口，避免把日间用户带进夜间通道 */}
            {nightNow ? (
              <Link href="/night" className="min-h-touch rounded-control border border-line-strong px-2 py-1 text-sm transition-colors duration-[120ms] active:bg-surface-2">
                夜间不舒服
              </Link>
            ) : null}
            <Link href="/setup" className="min-h-touch rounded-control border border-line-strong px-2 py-1 text-sm transition-colors duration-[120ms] active:bg-surface-2">
              配对与自检
            </Link>
          </div>
        </Section>
      ) : null}

      <Section title="你可以这样问">
        <div className="flex flex-wrap gap-2">
          {noDevice
            ? null
            : QUICK_ASKS.map((q) => (
                <Link
                  key={q.prompt}
                  href={`/chat?q=${encodeURIComponent(q.prompt)}`}
                  className="min-h-touch rounded-control border border-line-strong px-3 py-2 text-sm transition-colors duration-[120ms] active:bg-surface-2"
                >
                  {q.label}
                  {q.note ? (
                    <span className="ml-1 text-meta text-ink-600">（{q.note}）</span>
                  ) : null}
                </Link>
              ))}
          <Link
            href={PB3_QUICK_ASK_HREF}
            className="min-h-touch rounded-control border border-line-strong px-3 py-2 text-sm transition-colors duration-[120ms] active:bg-surface-2"
          >
            {PB3_QUICK_ASK_LABEL}
          </Link>
        </div>
      </Section>

      {entry.showTodos ? (
        <Section title="你可以做什么" desc="点开后会直接进入对话">
          <ul className="grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] gap-2">
            {capabilities(noDevice).map((c) => (
              <li key={c.label}>
                <Link
                  href={c.href}
                  className="flex min-h-touch flex-col justify-center rounded-control border border-line-strong px-2 py-2 text-sm transition-colors duration-[120ms] active:bg-surface-2"
                >
                  <span className="text-ink-900">{c.label}</span>
                  <span className="text-meta text-ink-600">{c.status}</span>
                </Link>
              </li>
            ))}
          </ul>
          <p className="mt-1 text-meta text-ink-600">也可以直接在下方输入框提问。</p>
        </Section>
      ) : null}

      <form
        onSubmit={submitAsk}
        className="sticky bottom-0 mt-2 flex flex-wrap items-center gap-2 bg-canvas pb-2 pt-2"
      >
        <label htmlFor="home-ask" className="sr-only">
          问点什么
        </label>
        <input
          id="home-ask"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="问点什么…"
          className="min-h-input min-w-0 flex-1 rounded-control border border-line-strong bg-surface px-3 text-body-sm text-ink-900"
        />
        <button
          type="submit"
          className="inline-flex min-h-touch items-center rounded-control bg-brand-700 px-4 text-body-sm font-medium text-white transition-colors duration-[120ms] active:bg-brand-800"
        >
          发送
        </button>
        <div className="w-full">
          <Disclaimer text={disclaimerText('SA-1', { short: true })} />
        </div>
      </form>
        </>
      )}
    </main>
  )
}

export default function HomePage() {
  return (
    <Suspense fallback={<p className="p-4 text-sm text-ink-600">加载中…</p>}>
      <HomeInner />
    </Suspense>
  )
}
