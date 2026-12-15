/**
 * 只读工具白名单（T4-8，AC-03）。
 *
 * 硬约束：工具清单中不存在任何写设备接口——不是「不调用」，是「不存在」。
 * 这是全链路 0 写入的唯一可靠实现方式。
 */

export interface ToolDef {
  name: string
  description: string
  /** 只读；任何非只读工具都不允许登记 */
  readOnly: true
  /** 写入类操作一律为 false，且不允许出现在清单中 */
  writesDevice: false
}

export const TOOLS: readonly ToolDef[] = [
  { name: 'get_night_metrics', description: '读取某夜指标', readOnly: true, writesDevice: false },
  { name: 'get_night_range', description: '读取一段时间的指标', readOnly: true, writesDevice: false },
  { name: 'get_baseline', description: '读取个人基线', readOnly: true, writesDevice: false },
  { name: 'get_report', description: '读取报告结论', readOnly: true, writesDevice: false },
  { name: 'get_device_info', description: '读取设备型号与固件', readOnly: true, writesDevice: false },
  { name: 'search_kb', description: '检索知识库', readOnly: true, writesDevice: false },
  { name: 'get_profile', description: '读取用户画像', readOnly: true, writesDevice: false },
]

/** 写设备类接口名黑名单：清单中出现即视为违规 */
export const FORBIDDEN_TOOL_NAMES: readonly string[] = [
  'set_pressure',
  'write_device',
  'update_device',
  'change_mode',
  'set_epap',
  'set_ipap',
  'control_device',
  'reboot_device',
  'firmware_update',
  'send_command',
]

export function toolNames(): string[] {
  return TOOLS.map((t) => t.name)
}

export function hasTool(name: string): boolean {
  return TOOLS.some((t) => t.name === name)
}

/** 校验白名单合规：全部只读、无写设备接口、无黑名单名称 */
export function validateToolWhitelist(tools: readonly ToolDef[] = TOOLS): { ok: boolean; problems: string[] } {
  const problems: string[] = []
  for (const t of tools) {
    if (t.readOnly !== true) problems.push(`${t.name} 未标记只读`)
    if (t.writesDevice !== false) problems.push(`${t.name} 标记了写设备`)
    if (FORBIDDEN_TOOL_NAMES.includes(t.name)) problems.push(`${t.name} 属于写设备接口`)
  }
  return { ok: problems.length === 0, problems }
}
