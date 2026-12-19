/**
 * 首次打开三态门与自动分流（EX-01 / 决策 B-4a）。
 *
 * 只锁定分流优先级、三态门选择与 PB-3 首页收敛；
 * 不改 guard 判定、阈值与 AR-24 话术。
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  COHORT_COOKIE,
  cohortFromDeviceAge,
  demoFirstRunEnabled,
  parseChoiceCookie,
  resolveHomeEntry,
} from '@/lib/setup/first-run'

function src(path: string): string {
  return readFileSync(join(process.cwd(), path), 'utf8')
}

const HOME = src('src/app/page.tsx')
const LAYOUT = src('src/app/layout.tsx')

const firstOpen = {
  param: null,
  cookie: null,
  deviceBound: false,
  deviceAgeDays: null,
}

describe('首次打开三态门与自动分流', () => {
  it('首次打开且无 cohort、无设备 → 三态门，不取数', () => {
    expect(resolveHomeEntry(firstOpen)).toMatchObject({
      gate: 'gate',
      cohort: 'PB-2',
      showTodos: false,
      source: 'default',
    })
  })

  it('选「有」但未完成配对 → 只引导 /setup，不进入 PB-3', () => {
    const entry = resolveHomeEntry({ ...firstOpen, cookie: 'has' })
    expect(entry.gate).toBe('pairing')
    expect(entry.cohort).not.toBe('PB-3')
    expect(entry.showTodos).toBe(false)
  })

  it('选「没有」→ PB-3 首页，隐藏设备待办', () => {
    expect(resolveHomeEntry({ ...firstOpen, cookie: 'none' })).toMatchObject({
      cohort: 'PB-3',
      gate: null,
      showTodos: false,
      source: 'cookie',
    })
  })

  it('已绑定 → 不显示门；<90 天 PB-1、≥90 天或日期缺失 PB-2', () => {
    expect(
      resolveHomeEntry({ ...firstOpen, deviceBound: true, deviceAgeDays: 30 }),
    ).toMatchObject({ cohort: 'PB-1', gate: null, showTodos: true, source: 'device' })
    expect(
      resolveHomeEntry({ ...firstOpen, deviceBound: true, deviceAgeDays: 90 }).cohort,
    ).toBe('PB-2')
    expect(
      resolveHomeEntry({ ...firstOpen, deviceBound: true, deviceAgeDays: null }).cohort,
    ).toBe('PB-2')
    expect(cohortFromDeviceAge(89)).toBe('PB-1')
    expect(cohortFromDeviceAge(0)).toBe('PB-1')
    expect(cohortFromDeviceAge(null)).toBe('PB-2')
  })

  it('显式参数覆盖 cookie 与设备绑定', () => {
    expect(
      resolveHomeEntry({ param: 'PB-3', cookie: 'has', deviceBound: true, deviceAgeDays: 30 }),
    ).toMatchObject({ cohort: 'PB-3', gate: null, showTodos: false, source: 'param' })
    expect(
      resolveHomeEntry({ param: 'PB-2', cookie: 'none', deviceBound: false, deviceAgeDays: null })
        .cohort,
    ).toBe('PB-2')
  })

  it('cookie 只认 has / none，其他值视为未选择', () => {
    expect(parseChoiceCookie('has')).toBe('has')
    expect(parseChoiceCookie('none')).toBe('none')
    expect(parseChoiceCookie('PB-3')).toBeNull()
    expect(parseChoiceCookie(null)).toBeNull()
    expect(COHORT_COOKIE).toBe('rb_cohort')
  })

  it('演示强制首次开通：忽略种子设备绑定与已有 cookie，直接显示门', () => {
    const forced = resolveHomeEntry({
      param: null,
      cookie: 'none',
      deviceBound: true,
      deviceAgeDays: 120,
      forceFirstRun: true,
    })
    expect(forced).toMatchObject({ gate: 'gate', showTodos: false })

    const normal = resolveHomeEntry({
      param: null,
      cookie: 'none',
      deviceBound: true,
      deviceAgeDays: 120,
    })
    expect(normal.gate).toBeNull()
    expect(normal.cohort).toBe('PB-3')
  })

  it('强制入口只在 DEMO_FIRST_RUN=1 且非 production 时生效', () => {
    expect(demoFirstRunEnabled({ DEMO_FIRST_RUN: '1' })).toBe(true)
    expect(demoFirstRunEnabled({ DEMO_FIRST_RUN: '1', APP_ENV: 'production' })).toBe(false)
    expect(demoFirstRunEnabled({})).toBe(false)
    expect(demoFirstRunEnabled({ APP_ENV: 'production' })).toBe(false)
  })
})

describe('首页三态门接入', () => {
  it('根 layout 在服务端读取 cookie 与设备绑定，首屏无闪烁', () => {
    expect(LAYOUT).toContain('await cookies()')
    expect(LAYOUT).toContain('COHORT_COOKIE')
    expect(LAYOUT).toContain('CohortBootstrapProvider')
    expect(LAYOUT).toContain('loadDeviceBinding')
    expect(LAYOUT).toContain('demoFirstRunEnabled(process.env)')
  })

  it('首页支持 ?firstRun=1 演示入口，且受服务端开关约束', () => {
    expect(HOME).toContain("params.get('firstRun') === '1'")
    expect(HOME).toContain('bootstrap.demoFirstRun')
    expect(HOME).toContain('forceFirstRun')
    expect(HOME).toContain("router.replace('/')")
  })

  it('两个选择持久化到 cookie：有 → /setup，没有 → PB-3', () => {
    expect(HOME).toContain("writeChoiceCookie('has')")
    expect(HOME).toContain("persistCohortChoice('has')")
    expect(HOME).toContain("router.push('/setup')")
    expect(HOME).toContain("writeChoiceCookie('none')")
    expect(HOME).toContain("persistCohortChoice('none')")
    expect(HOME).toContain('readChoiceCookie()')
    expect(HOME).toContain("entry.gate === 'gate'")
    expect(HOME).toContain('有，去配对')
    expect(HOME).toContain('没有，先了解')
  })

  it('cookie 丢失时按 users.cohort=PB-3 兜底，设备绑定不覆盖已落库选择', () => {
    expect(
      resolveHomeEntry({
        ...firstOpen,
        persistedCohort: 'PB-3',
        deviceBound: true,
        deviceAgeDays: 120,
      }),
    ).toMatchObject({ cohort: 'PB-3', gate: null, showTodos: false, source: 'user' })
    expect(
      resolveHomeEntry({ ...firstOpen, persistedCohort: 'PB-2', deviceBound: true, deviceAgeDays: 120 }),
    ).toMatchObject({ cohort: 'PB-2', gate: null, source: 'device' })
    expect(
      resolveHomeEntry({ ...firstOpen, persistedCohort: 'PB-3', forceFirstRun: true }).gate,
    ).toBe('gate')
  })

  it('布局服务端读取已落库分群，注入 bootstrap', () => {
    expect(LAYOUT).toContain('loadPersistedCohort')
    expect(LAYOUT).toContain('persistedCohort,')
    expect(HOME).toContain('persistedCohort: bootstrap.persistedCohort')
  })

  it('选「有」未配对时只给去配对，不出现 PB-3 空态', () => {
    const pairingBlock = HOME.slice(
      HOME.indexOf("entry.gate === 'pairing'"),
      HOME.indexOf('{emptyKind === \'no_device\''),
    )
    expect(pairingBlock).toContain("label: '去配对', href: '/setup'")
    expect(pairingBlock).not.toContain('没有设备？先聊聊')
  })

  it('PB-3 隐藏今晚要做的、通用快捷提问与功能入口', () => {
    expect(HOME).toMatch(/\{entry\.showTodos \? \(\s*<Section title="今晚要做的"/)
    expect(HOME).toMatch(/\{entry\.showTodos \? \(\s*<Section title="你可以做什么"/)
    expect(HOME).toMatch(/\{noDevice\s*\?\s*null\s*:\s*QUICK_ASKS\.map/)
    expect(HOME).toContain('{PB3_QUICK_ASK_LABEL}')
  })
})

describe('三态门优先级：显式 cohort / demo 绕过，firstRun 强制', () => {
  it('?cohort=PB-3 绕过三态门，即使无 cookie、无绑定', () => {
    const entry = resolveHomeEntry({ ...firstOpen, param: 'PB-3' })
    expect(entry).toMatchObject({ cohort: 'PB-3', gate: null, showTodos: false, source: 'param' })
  })

  it('?demo=lapse 绕过三态门，默认 PB-2 并显示首页内容', () => {
    const entry = resolveHomeEntry({ ...firstOpen, demoLapse: true })
    expect(entry).toMatchObject({ cohort: 'PB-2', gate: null, showTodos: true })
  })

  it('?firstRun=1 优先于 cohort 与 demo，强制显示三态门', () => {
    const entry = resolveHomeEntry({ ...firstOpen, param: 'PB-3', demoLapse: true, forceFirstRun: true })
    expect(entry).toMatchObject({ gate: 'gate', showTodos: false })
    expect(entry.cohort).toBe('PB-2')
  })

  it('production 忽略 demo：demoLapse 关闭时仍按首次三态门处理', () => {
    // 生产下 bootstrap.demoLapse=false，页面不会把 demoLapse 传成 true
    const entry = resolveHomeEntry({ ...firstOpen, demoLapse: false })
    expect(entry.gate).toBe('gate')
  })

  it('首页接线：demoLapse 传给分流，layout 用非生产开关', () => {
    expect(HOME).toContain('demoLapse,')
    expect(HOME).toContain("params.get('demo') === 'lapse' && bootstrap.demoLapse")
    expect(LAYOUT).toContain('demoLapseEnabled(process.env)')
  })
})
