/**
 * UI-7 体验收口（规范 §6/§8/§9；AC-16/19/20）。
 *
 * 覆盖全站 20 页的骨架与容器、打印版式、弱网慢加载、空态/降级出口、
 * 语义与对比度收敛。阈值、话术与判定语义不在本测试内改动。
 */

import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  COLOR_PAIRS,
  FORBIDDEN_LAYOUT_CLASSES,
  MIN_TOUCH_PT,
  checkA11y,
  contrastRatio,
  extractCssBlock,
} from '@/lib/acceptance/a11y'
import { SLOW_LOAD_MS, SlowLoadError, fetchJson } from '@/lib/ui/fetch'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement } from 'react'
import { TrendChart } from '@/components/TrendChart'
import type { ChartSpec } from '@/lib/reports/chart-spec'

/** M1 的 20 页（PG-01~27 中 M1 批次） */
const PAGES = [
  'page.tsx',
  'chat/page.tsx',
  'night/page.tsx',
  'handoff/page.tsx',
  'disclaimer/page.tsx',
  'reports/page.tsx',
  'reports/morning/page.tsx',
  'reports/metric/page.tsx',
  'reports/trace/page.tsx',
  'reports/visit-pack/page.tsx',
  'prewear/page.tsx',
  'readiness/page.tsx',
  'using/page.tsx',
  'disconnect/page.tsx',
  'setup/page.tsx',
  'capabilities/page.tsx',
  'messages/page.tsx',
  'sessions/page.tsx',
  'settings/profile/page.tsx',
  'settings/privacy/page.tsx',
] as const

function page(path: string): string {
  return readFileSync(join(process.cwd(), 'src/app', path), 'utf8')
}

function component(path: string): string {
  return readFileSync(join(process.cwd(), 'src/components', path), 'utf8')
}

const css = readFileSync(join(process.cwd(), 'src/app/globals.css'), 'utf8')

describe('20 页容器：min-h-dvh + 单列边距（§9.2）', () => {
  it('页面清单完整且文件存在', () => {
    expect(PAGES).toHaveLength(20)
    for (const p of PAGES) expect(existsSync(join(process.cwd(), 'src/app', p)), p).toBe(true)
  })

  it('主容器统一 min-h-dvh，不用 min-h-screen', () => {
    for (const p of PAGES) {
      const src = page(p)
      expect(src, `${p} 缺少 min-h-dvh`).toContain('min-h-dvh')
      expect(src, `${p} 仍用 min-h-screen`).not.toContain('min-h-screen')
    }
  })

  it('正文页有 16pt 页边距与最大宽度，不横向撑开', () => {
    for (const p of PAGES) {
      const src = page(p)
      expect(src, `${p} 缺少 px-4`).toContain('px-4')
      expect(src, `${p} 缺少 max-w-`).toMatch(/max-w-(md|\[)/)
    }
  })

  it('每页只有一个 h1，标题不截断', () => {
    for (const p of PAGES) {
      const src = page(p)
      const h1Count = (src.match(/<h1/g) ?? []).length
      // 使用 AppBar 的页面，h1 由组件统一渲染（AppBar 内 1 个）
      if (src.includes('<AppBar')) expect(h1Count, `${p} 不应再自造 h1`).toBe(0)
      else expect(h1Count, `${p} 的 h1 数量`).toBe(1)
      expect(src).not.toContain('truncate')
    }
  })

  it('顶栏标题可换行且最多两行（AppBar）', () => {
    const src = component('AppBar.tsx')
    expect(src).toContain('flex-col')
    expect(src).toContain('w-full break-words')
    expect(src).toContain('line-clamp-2')
    expect(src).toContain('max-h-[96px]')
  })
})

describe('打印版式（PG-15 / §9.3）', () => {
  it('@page 为 A4、16mm 页边距', () => {
    const block = extractCssBlock(css, '@page')
    expect(block).toContain('size: A4')
    expect(block).toContain('margin: 16mm')
  })

  it('@media print 黑白可读、12px、隐藏交互元素', () => {
    const block = extractCssBlock(css, '@media print')
    expect(block).toBeTruthy()
    expect(block).toContain('background: #ffffff')
    expect(block).toContain('color: #000000')
    expect(block).toContain('font-size: 9pt')
    expect(block).toContain('.no-print')
    expect(block).toContain('.print-only')
    expect(block).toContain('break-inside: avoid')
    expect(block).toContain('button')
  })

  it('复诊材料页给打印按钮与打印专属说明', () => {
    const src = page('reports/visit-pack/page.tsx')
    expect(src).toContain('window.print()')
    expect(src).toContain('print-only')
    expect(src).toContain('打印版')
  })

  it('打印段允许固定 12px，不被 rem 检查误判', () => {
    const r = checkA11y()
    expect(r.scalableFont).toBe(true)
    expect(r.printOk).toBe(true)
  })

  it('打印按 A4 宽度排版并隐藏未勾选字段（Q6）', () => {
    const block = extractCssBlock(css, '@media print')
    expect(block).toContain('max-width: none')
    expect(block).toContain('.print-hide')
    expect(block).toContain('.print-trend li')
    const src = page('reports/visit-pack/page.tsx')
    expect(src).toContain('print-hide')
    expect(src).toContain('print-trend')
  })
})

describe('弱网与慢加载（§6.5/§9.4）', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('超时阈值为 12s', () => {
    expect(SLOW_LOAD_MS).toBe(12000)
  })

  it('超过阈值中止请求并抛 SlowLoadError', async () => {
    vi.useFakeTimers()
    vi.spyOn(globalThis, 'fetch').mockImplementation(((
      _input: RequestInfo | URL,
      init?: RequestInit,
    ) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const error = new Error('aborted')
          error.name = 'AbortError'
          reject(error)
        })
      })) as unknown as typeof fetch)

    const pending = fetchJson('/api/slow')
    const assertion = expect(pending).rejects.toBeInstanceOf(SlowLoadError)
    await vi.advanceTimersByTimeAsync(SLOW_LOAD_MS + 1)
    await assertion
  })

  it('正常返回时直接给出 JSON，非 2xx 抛错', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ ok: 1 }), { status: 200, headers: { 'content-type': 'application/json' } }),
    )
    await expect(fetchJson<{ ok: number }>('/api/ok')).resolves.toEqual({ ok: 1 })

    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ error: 'x' }), { status: 500, headers: { 'content-type': 'application/json' } }),
    )
    await expect(fetchJson('/api/bad')).rejects.toThrow()
  })

  it('首页与周报用 fetchJson，并给骨架而非「加载中…」', () => {
    for (const p of ['page.tsx', 'reports/page.tsx']) {
      const src = page(p)
      expect(src, `${p} 未用 fetchJson`).toContain('fetchJson')
      expect(src, `${p} 缺少骨架`).toContain('animate-pulse')
      expect(src, `${p} 缺少弱网出口`).toMatch(/弱网|网络有点慢/)
    }
  })

  it('首页骨架不出现「请稍候/系统繁忙」这类无出口文案', () => {
    const src = page('page.tsx')
    expect(src).not.toContain('请稍候')
    expect(src).not.toContain('系统繁忙')
  })
})

describe('空态与降级出口（§6.3 红线 10）', () => {
  it('降级页都至少给一个出口', () => {
    for (const p of ['prewear/page.tsx', 'disconnect/page.tsx', 'night/page.tsx', 'handoff/page.tsx', 'using/page.tsx']) {
      const src = page(p)
      expect(src, `${p} 的降级缺出口`).toMatch(/secondaryAction|action=\{|action="/)
    }
  })

  it('消息中心空态给两个出口', () => {
    const src = page('messages/page.tsx')
    expect(src).toContain('调整提醒策略')
    expect(src).toContain('看晨间摘要')
  })

  it('对话页消息列表 role=log，整条完成时播报一次', () => {
    const src = page('chat/page.tsx')
    expect(src).toContain('role="log"')
    expect(src).toContain('aria-live="polite"')
  })
})

describe('颜色与对比度收敛（AC-20）', () => {
  it('不再出现非 token 语义色类', () => {
    const dirs = ['src/app', 'src/components']
    const files: string[] = []
    const walk = (dir: string) => {
      const abs = join(process.cwd(), dir)
      for (const name of readdirSync(abs)) {
        const rel = join(dir, name)
        if (statSync(join(process.cwd(), rel)).isDirectory()) walk(rel)
        else if (rel.endsWith('.tsx')) files.push(rel)
      }
    }
    for (const d of dirs) walk(d)
    for (const f of files) {
      const src = readFileSync(join(process.cwd(), f), 'utf8')
      expect(src, `${f} 仍用非 token 颜色`).not.toMatch(
        /(text|bg|border)-(amber|emerald|red|sky|slate)-\d{2,3}/,
      )
    }
  })

  it('24 组色对全部 ≥4.5:1', () => {
    expect(COLOR_PAIRS).toHaveLength(24)
    for (const pair of COLOR_PAIRS) {
      expect(contrastRatio(pair.fg, pair.bg), pair.name).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('禁用布局类与最小触控常量', () => {
    expect([...FORBIDDEN_LAYOUT_CLASSES]).toEqual(['min-h-screen', 'truncate', 'whitespace-nowrap'])
    expect(MIN_TOUCH_PT).toBe(44)
  })

  it('a11y 静态检查全绿', () => {
    const r = checkA11y()
    expect(r.problems).toEqual([])
    expect(r.printOk).toBe(true)
    expect(r.layoutOk).toBe(true)
    expect(r.passed).toBe(true)
  })
})

describe('图表与 320 宽（§8.2/§9.3）', () => {
  const chart: ChartSpec = {
    key: 'usage',
    title: '使用时长在你的基线附近',
    metric: '使用时长',
    unit: '小时',
    mode: 'trend',
    points: [
      { nightDate: '03-09', value: 6.1, status: 'ok' },
      { nightDate: '03-10', value: null, status: 'missing' },
      { nightDate: '03-11', value: 5.2, status: 'watch' },
    ],
    reference: { value: 4, label: '基线 4 小时' },
    legend: [
      { status: 'ok', marker: '✓', label: '在基线附近' },
      { status: 'watch', marker: '!', label: '低于基线' },
    ],
    note: null,
    caliber: '设备端口径',
    sampleNights: 2,
  }

  it('图表高度用 aspect-ratio，不用固定高', () => {
    const out = renderToStaticMarkup(createElement(TrendChart, { chart }))
    expect(out).toContain('aspect-[300/110]')
    expect(out).not.toContain('h-28')
    expect(out).toContain('role="img"')
  })

  it('明细列表用 auto-fit 栅格，窄屏自动单列', () => {
    const out = renderToStaticMarkup(createElement(TrendChart, { chart }))
    expect(out).toContain('repeat(auto-fit,minmax(9rem,1fr))')
    expect(out).not.toContain('grid-cols-2')
  })

  it('无数据点不画 0 值曲线', () => {
    const out = renderToStaticMarkup(createElement(TrendChart, { chart }))
    expect(out).toContain('无有效数据')
  })
})
