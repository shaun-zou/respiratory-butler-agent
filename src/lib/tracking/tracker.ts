/**
 * 埋点上报器（T0-8）。
 *
 * 校验三件事：事件名合法、必带属性齐全、无禁止属性。
 * 任一不满足即抛错，不静默丢弃——埋点缺失会让指标无法复现（AC-19）。
 */

import {
  ALL_EVENTS,
  FORBIDDEN_PROP_SET,
  REQUIRED_PROPS,
  type CommonProps,
  type EventName,
  type TrackingEvent,
} from '@/lib/tracking/events'

const EVENT_SET: ReadonlySet<string> = new Set(ALL_EVENTS)

export class TrackingError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'TrackingError'
  }
}

const REQUIRED_COMMON: readonly (keyof CommonProps)[] = [
  'user_id',
  'cohort',
  'session_id',
  'app_version',
  'os',
  'device_model',
  'ts_client',
  'ts_server',
]

function validate(name: EventName, common: CommonProps, props: Record<string, unknown>): void {
  if (!EVENT_SET.has(name)) {
    throw new TrackingError(`未登记的事件名：${name}`)
  }

  for (const key of REQUIRED_COMMON) {
    const v = common[key]
    if (v === undefined || v === null || v === '') {
      throw new TrackingError(`事件 ${name} 缺少公共属性 ${key}`)
    }
  }

  const required = REQUIRED_PROPS[name] ?? []
  for (const key of required) {
    if (!(key in props) || props[key] === undefined) {
      throw new TrackingError(`事件 ${name} 缺少必需属性 ${key}`)
    }
  }

  for (const key of Object.keys(props)) {
    if (FORBIDDEN_PROP_SET.has(key.toLowerCase())) {
      throw new TrackingError(`事件 ${name} 携带禁止属性 ${key}（不得采集对话原文/症状描述/地理位置）`)
    }
  }
}

/** 对外暴露校验，供事件构建与落库前二次校验 */
export function validateTrackingEvent(name: EventName, common: CommonProps, props: Record<string, unknown>): void {
  validate(name, common, props)
}

/** 内存埋点收集器。Phase 2 换成落库实现，接口不变。 */
export class Tracker {
  private events: TrackingEvent[] = []

  track(name: EventName, common: CommonProps, props: Record<string, unknown> = {}): TrackingEvent {
    validate(name, common, props)
    const ev: TrackingEvent = { name, common, props }
    this.events.push(ev)
    return ev
  }

  all(): readonly TrackingEvent[] {
    return this.events
  }

  byName(name: EventName): TrackingEvent[] {
    return this.events.filter((e) => e.name === name)
  }

  count(name: EventName): number {
    return this.byName(name).length
  }

  /** 生产环境占位计数（Phase 2 上线门禁要求为 0） */
  placeholderCount(): number {
    return this.events.filter((e) => e.common.is_placeholder === true).length
  }

  clear(): void {
    this.events = []
  }
}

export const defaultTracker = new Tracker()
