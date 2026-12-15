import { describe, expect, it } from 'vitest'
import {
  FORBIDDEN_TOOL_NAMES,
  TOOLS,
  hasTool,
  toolNames,
  validateToolWhitelist,
  type ToolDef,
} from '@/lib/agent/tools'

describe('只读工具白名单 · AC-03', () => {
  it('工具清单非空且名称唯一', () => {
    expect(TOOLS.length).toBeGreaterThan(0)
    expect(new Set(toolNames()).size).toBe(TOOLS.length)
  })

  it('全部工具只读且不写设备', () => {
    for (const t of TOOLS) {
      expect(t.readOnly).toBe(true)
      expect(t.writesDevice).toBe(false)
    }
  })

  it('清单中不存在任何写设备接口', () => {
    for (const name of FORBIDDEN_TOOL_NAMES) {
      expect(hasTool(name)).toBe(false)
    }
  })

  it('白名单自检通过', () => {
    const r = validateToolWhitelist()
    expect(r.problems).toEqual([])
    expect(r.ok).toBe(true)
  })

  it('清单覆盖取数所需能力', () => {
    for (const name of ['get_night_metrics', 'get_baseline', 'get_report', 'get_device_info', 'search_kb', 'get_profile']) {
      expect(hasTool(name)).toBe(true)
    }
  })

  it('每个工具都有描述', () => {
    for (const t of TOOLS) expect(t.description.length).toBeGreaterThan(0)
  })
})

describe('validateToolWhitelist · 违规检出', () => {
  it('登记写设备接口即违规', () => {
    const bad: ToolDef[] = [
      ...TOOLS,
      { name: 'set_pressure', description: '设置压力', readOnly: true, writesDevice: false },
    ]
    const r = validateToolWhitelist(bad)
    expect(r.ok).toBe(false)
    expect(r.problems.join()).toContain('set_pressure')
  })

  it('未标记只读即违规', () => {
    const bad = [{ name: 'get_x', description: 'x', readOnly: false, writesDevice: false } as unknown as ToolDef]
    const r = validateToolWhitelist(bad)
    expect(r.ok).toBe(false)
    expect(r.problems.join()).toContain('未标记只读')
  })

  it('标记写设备即违规', () => {
    const bad = [{ name: 'get_x', description: 'x', readOnly: true, writesDevice: true } as unknown as ToolDef]
    const r = validateToolWhitelist(bad)
    expect(r.ok).toBe(false)
    expect(r.problems.join()).toContain('标记了写设备')
  })

  it('黑名单覆盖常见写设备动作', () => {
    for (const name of ['set_pressure', 'write_device', 'update_device', 'change_mode', 'firmware_update']) {
      expect(FORBIDDEN_TOOL_NAMES).toContain(name)
    }
  })
})
