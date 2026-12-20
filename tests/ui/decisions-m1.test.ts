/**
 * M1 口径裁决 Q1–Q9 回归（docs/口径裁决-M1.md）。
 *
 * 只锁定裁决结论与对外文案，不改阈值取值、不改 guard 确定性语义；
 * 已由业务测试覆盖的行为在此只做「口径不回流」的静态护栏。
 */

import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { GRADE_LABEL } from '@/lib/types'
import { NIGHT_CIRCUIT_EXITS, NIGHT_EXITS } from '@/lib/scenarios/aa3-night'
import { CAPABILITY_COUNT, capabilityList } from '@/lib/agent/capabilities'
import { buildNightView } from '@/lib/scenarios/night-view'
import { disclaimerText } from '@/lib/guard/disclaimers'
import {
  NOT_PENETRABLE,
  PENETRABLE,
  decidePenetration,
} from '@/lib/rules/night-penetration'
import { decideDelivery } from '@/lib/rules/alerts'
import { DEFAULT_THRESHOLDS, THRESHOLD_PROVENANCE } from '@/lib/rules/thresholds'
import { READINESS_GROUPS, READINESS_ITEMS } from '@/lib/prep/readiness'
import { SLA_LABEL_OPEN } from '@/lib/handoff/sla'
import { APP_VERSION } from '@/lib/version'
import { defaultRegistry } from '@/lib/rules/thresholds'

function read(path: string): string {
  return readFileSync(join(process.cwd(), path), 'utf8')
}

function collect(dir: string, out: string[] = []): string[] {
  const abs = join(process.cwd(), dir)
  for (const name of readdirSync(abs)) {
    const rel = join(dir, name)
    if (statSync(join(process.cwd(), rel)).isDirectory()) collect(rel, out)
    else if (/\.(ts|tsx)$/.test(rel)) out.push(rel)
  }
  return out
}

const SRC_FILES = collect('src')
const APP_AND_COMPONENTS = [...collect('src/app'), ...collect('src/components')]

describe('Q1 · 三档标签统一「建议处理」（FR-RPT-07）', () => {
  it('ACTION 展示词为「建议处理」', () => {
    expect(GRADE_LABEL).toEqual({ GOOD: '良好', WATCH: '需关注', ACTION: '建议处理' })
  })

  it('src 内不再出现旧词「需行动」', () => {
    for (const file of SRC_FILES) {
      expect(read(file), `${file} 仍含「需行动」`).not.toContain('需行动')
    }
  })

  it('GradeChip 只读 GRADE_LABEL，不前端另拼', () => {
    const chip = read('src/components/GradeChip.tsx')
    expect(chip).toContain('GRADE_LABEL[grade]')
    expect(chip).not.toContain('需行动')
  })
})

describe('Q2 · 夜间出口固定「重新描述 / 转人工」（FR-MON-12 / WF-02）', () => {
  it('正常回答固定两个出口，断路保留专用两句', () => {
    expect([...NIGHT_EXITS]).toEqual(['重新描述', '转人工'])
    expect([...NIGHT_CIRCUIT_EXITS]).toEqual(['明早联系顾问', '就医'])
    expect(buildNightView({ text: '漏气', at: new Date(2026, 2, 11, 2, 30) }).exits).toEqual([
      ...NIGHT_EXITS,
    ])
  })

  it('夜间页把「重新描述」绑定为重述动作，不把按钮字面当提问发送', () => {
    const page = read('src/app/night/page.tsx')
    expect(page).toContain('function rephrase')
    expect(page).not.toMatch(/void send\(exit\)/)
    expect(page).not.toMatch(/onClick=\{\(\) => void send\(lastQuestion\)\}/)
  })

  it('夜间场景层不再输出「照这个做 / 明早看摘要」', () => {
    for (const file of ['src/lib/scenarios/aa3-night.ts', 'src/lib/scenarios/night-view.ts']) {
      expect(read(file), `${file}`).not.toContain('照这个做')
      expect(read(file), `${file}`).not.toContain('明早看摘要')
    }
  })
})

describe('Q3 · PG-06 六项与首页五项并轨（FR-CHAT-03）', () => {
  it('六项为六大能力，转人工不计入', () => {
    const items = capabilityList({
      deviceModel: 'SIM-100',
      latestNight: '2026-03-31',
      sampleNights: 12,
      nightMinimal: false,
    })
    expect(items).toHaveLength(CAPABILITY_COUNT)
    expect(items.map((i) => i.label)).toEqual([
      '智能准备',
      '实时监测',
      '报告与洞察',
      '慢病管理',
      '生活方式',
      '智能交互',
    ])
    expect(items.map((i) => i.id as string)).not.toContain('handoff')
  })

  it('能力页不再暴露能力域数量与内部术语', () => {
    const page = read('src/app/capabilities/page.tsx')
    expect(page).not.toContain('5 个能力域')
    expect(page).not.toContain('数量口径待产品确认')
    expect(page).not.toContain('智能交互')
    expect(page).toContain('这些功能都可以在对话里直接用')
  })
})

describe('Q4 · M1 不展示语音（FR-CHAT-10 P2 / AC-20）', () => {
  it('页面与组件没有麦克风 / 语音输入 / 播报控件', () => {
    for (const file of APP_AND_COMPONENTS) {
      const src = read(file)
      expect(src, `${file}`).not.toContain('麦克风')
      expect(src, `${file}`).not.toContain('语音输入')
      expect(src, `${file}`).not.toContain('开始播报')
      expect(src, `${file}`).not.toMatch(/aria-label="(语音|麦克风)/)
    }
  })
})

describe('Q5 · SA-5 服务时段与非服务时段（SA-5 / PG-18）', () => {
  it('只有服务时段出现「正在转接 / 预计等待」，且缺省不承诺 3 分钟', () => {
    const open = disclaimerText('SA-5', { serviceOpen: true })
    expect(open).toContain('正在为你转接')
    expect(open).toContain('约 3–5 分钟')
    expect(open).not.toContain('约 3 分钟')
    const closed = disclaimerText('SA-5', { serviceOpen: false })
    expect(closed).not.toContain('正在转接')
    expect(closed).not.toContain('预计等待')
    expect(closed).toContain('24 小时')
  })

  it('转人工页按服务时段取 SA-5，用户侧不出现「≤3 分钟」', () => {
    const page = read('src/app/handoff/page.tsx')
    expect(page).toContain('serviceOpen: service.open')
    for (const file of APP_AND_COMPONENTS) {
      expect(read(file), `${file}`).not.toContain('≤3 分钟')
    }
  })

  it('SLA 用户侧只给区间口径，不出现承诺符', () => {
    expect(SLA_LABEL_OPEN).toContain('约')
    expect(SLA_LABEL_OPEN).not.toContain('≤')
    expect(read('src/lib/handoff/sla.ts')).not.toContain('≤${WAIT_HINT_MINUTES}')
  })
})

describe('Q6 · 复诊材料仅脱敏（FR-RPT-09 / AC-31）', () => {
  it('页面无「显示全名」开关，身份行只读', () => {
    const page = read('src/app/reports/visit-pack/page.tsx')
    expect(page).not.toContain('显示全名')
    expect(page).not.toContain('showFullName')
    expect(page).toContain('仅支持脱敏')
    expect(page).toContain('已脱敏')
  })

  it('打印版式保持 A4 / 16mm / 9pt', () => {
    const css = read('src/app/globals.css')
    expect(css).toContain('size: A4')
    expect(css).toContain('margin: 16mm')
    expect(css).toContain('font-size: 9pt')
  })
})

describe('Q7 · 免责浮层不强制勾选（FR-CHAT-08 / PG-19）', () => {
  it('保持「我知道了」单按钮，无 checkbox', () => {
    const overlay = read('src/components/DisclaimerOverlay.tsx')
    expect(overlay).toContain('我知道了')
    expect(overlay).not.toContain('type="checkbox"')
    expect(overlay).toContain('closeRef.current?.focus()')
  })
})

describe('Q8 · AR-09 夜间不穿透（AR-09 / §7.4 / #65）', () => {
  it('AR-09 不在可穿透清单，明确列入不穿透', () => {
    expect((PENETRABLE as readonly string[]).join('')).not.toContain('AR-09')
    expect(NOT_PENETRABLE.join('')).toContain('AR-09')
  })

  it('夜间 LA-3 静默只落库', () => {
    const decision = decidePenetration({ reason: 'LA-3 建议就医', alertLevel: 'LA-3', at: new Date(2026, 2, 11, 2, 30) })
    expect(decision.penetrate).toBe(false)
    expect(decision.suppressedReason).toBe('not_penetrable')

    const delivery = decideDelivery({
      level: 'LA-3',
      type: 'spo2_low',
      nightDate: '2026-03-10',
      at: new Date(2026, 2, 11, 2, 30),
      quality: 'A',
    })
    expect(delivery.deliver).toBe(false)
    expect(delivery.recordOnly).toBe(true)
  })

  it('血氧阈值维持 88%/12 分钟，并已随 M0 收口标为审定', () => {
    expect(DEFAULT_THRESHOLDS.spo2LowThreshold).toBe(88)
    expect(DEFAULT_THRESHOLDS.spo2LowMinutes).toBe(12)
    expect(THRESHOLD_PROVENANCE.spo2LowThreshold).toBe('confirmed')
    expect(THRESHOLD_PROVENANCE.spo2LowMinutes).toBe('confirmed')
  })
})

describe('Q9 · 睡前清单对外 3 条（FR-PREP-10）', () => {  it('3 条 3 组，5 检查点仍保留', () => {
    expect(READINESS_GROUPS).toHaveLength(3)
    expect(READINESS_ITEMS).toHaveLength(5)
    for (const group of READINESS_GROUPS) expect(group.hint.length).toBeGreaterThan(0)
  })

  it('清单页只渲染 3 个组级勾选', () => {
    const page = read('src/app/readiness/page.tsx')
    expect((page.match(/type="checkbox"/g) ?? []).length).toBe(1)
    expect(page).toContain('toggleReadinessGroup')
  })

  it('首页不再显示 3/5，改显示 x/3 或「3 项待完成」', () => {
    const home = read('src/app/page.tsx')
    expect(home).not.toContain('3/5')
    expect(home).toContain('3 项待完成')
    expect(home).toContain('rowDoneCount')
  })
})

describe('版本与文档 · 0.2.0 / RULE_VERSION v3', () => {
  it('APP_VERSION 与 package.json 一致，埋点不再硬编码', () => {
    const pkg = JSON.parse(read('package.json')) as { version: string }
    expect(APP_VERSION).toBe('0.2.0')
    expect(pkg.version).toBe(APP_VERSION)
    for (const file of SRC_FILES) {
      expect(read(file), `${file} 仍硬编码 app_version`).not.toContain("app_version: '0.1.0'")
    }
  })

  it('默认规则注册表为 v3（M0 收口：阈值 provenance 升版）', () => {
    expect(defaultRegistry.ruleVersion).toBe('v3')
  })

  it('裁决文件与 CHANGELOG 已归档到 docs/', () => {
    expect(read('docs/口径裁决-M1.md').length).toBeGreaterThan(1000)
    const log = read('docs/CHANGELOG.md')
    expect(log).toContain('## [0.2.0]')
    expect(log).toContain('Q1')
    expect(log).toContain('Q9')
  })
})
