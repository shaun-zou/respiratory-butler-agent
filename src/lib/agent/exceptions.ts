/**
 * 异常与降级矩阵落地（T3-9，修订稿 §10.6，EX-01 ~ EX-28）。
 *
 * 每条异常有：判定信号、用户可见表现、系统动作、恢复条件、埋点。
 * 三条原则：缺失即沉默、安全优先于体验、不假装成功。
 */

import type { EventName } from '@/lib/tracking/events'

export type ExCode =
  | 'EX-01'
  | 'EX-02'
  | 'EX-03'
  | 'EX-04'
  | 'EX-05'
  | 'EX-06'
  | 'EX-07'
  | 'EX-08'
  | 'EX-09'
  | 'EX-10'
  | 'EX-11'
  | 'EX-12'
  | 'EX-13'
  | 'EX-14'
  | 'EX-15'
  | 'EX-16'
  | 'EX-17'
  | 'EX-18'
  | 'EX-19'
  | 'EX-20'
  | 'EX-21'
  | 'EX-22'
  | 'EX-23'
  | 'EX-24'
  | 'EX-25'
  | 'EX-26'
  | 'EX-27'
  | 'EX-28'

export interface ExDefinition {
  code: ExCode
  name: string
  /** 判定信号 */
  signal: string
  /** 用户可见表现 */
  userText: string
  /** 系统动作（对应 13 步链路） */
  action: string
  /** 恢复条件 */
  recovery: string
  /** 埋点事件 */
  trackingEvent: EventName
  /** 缺失即沉默：不出结论 */
  silent: boolean
  /** 是否走本地规则、不依赖模型 */
  localOnly: boolean
}

export const EX_DEFINITIONS: readonly ExDefinition[] = [
  {
    code: 'EX-01',
    name: '设备未绑定 / 未激活',
    signal: '账号下无已绑定设备',
    userText: '还没有绑定设备。',
    action: '不进入取数（第 6 步），直接给配对入口',
    recovery: '绑定成功',
    trackingEvent: 'degrade_triggered',
    silent: true,
    localOnly: true,
  },
  {
    code: 'EX-02',
    name: '当夜无数据（未使用）',
    signal: 'nights 无记录',
    userText: '昨夜未使用。',
    action: '结论分档置空，不进规则判定（第 7 步）',
    recovery: '次夜有数据',
    trackingEvent: 'degrade_triggered',
    silent: true,
    localOnly: true,
  },
  {
    code: 'EX-03',
    name: '数据不完整（B 级）',
    signal: '关键字段齐全但样本不足 / 时段缺口',
    userText: '基于 N 晚样本。',
    action: '降级措辞，禁止趋势斜率与归因（第 7 步）',
    recovery: '补足样本晚数',
    trackingEvent: 'degrade_triggered',
    silent: false,
    localOnly: true,
  },
  {
    code: 'EX-04',
    name: '数据可疑（C 级）',
    signal: '三项校验以上冲突',
    userText: '请核对设备。',
    action: '结论分档置空，不写回画像（第 9、13 步）',
    recovery: '校验通过',
    trackingEvent: 'degrade_triggered',
    silent: true,
    localOnly: true,
  },
  {
    code: 'EX-05',
    name: '数据缺失（D 级）',
    signal: '遥测未上报或解析失败',
    userText: '未上报。',
    action: '同 EX-04，且不参与依从性统计',
    recovery: '设备恢复上报',
    trackingEvent: 'degrade_triggered',
    silent: true,
    localOnly: true,
  },
  {
    code: 'EX-06',
    name: '跨夜断档',
    signal: '单夜内段间隔 >2h',
    userText: '中途断连。',
    action: '分段记账，不做整夜达标判定',
    recovery: '连续 ≥2 晚正常',
    trackingEvent: 'degrade_triggered',
    silent: true,
    localOnly: true,
  },
  {
    code: 'EX-07',
    name: '设备时钟 / 时区异常',
    signal: '漂移 >120s 或跨窗口边界',
    userText: '',
    action: '按 DR-04 强制归夜，异常入 quality_reasons',
    recovery: '下一夜正常',
    trackingEvent: 'degrade_triggered',
    silent: true,
    localOnly: true,
  },
  {
    code: 'EX-08',
    name: '治疗夜边界',
    signal: '段落在口径窗口外',
    userText: '含窗外时段，已单独记账。',
    action: '白天补觉标 is_nap，不并入达标判定',
    recovery: '—',
    trackingEvent: 'degrade_triggered',
    silent: false,
    localOnly: true,
  },
  {
    code: 'EX-09',
    name: '模型超时',
    signal: '首字 P95 >2s 或总超时',
    userText: '这次没生成好，请重新描述。',
    action: '第 9 步中止 → 回退模板句（第 10、11 步）',
    recovery: '重试成功',
    trackingEvent: 'model_timeout',
    silent: false,
    localOnly: false,
  },
  {
    code: 'EX-10',
    name: '模型不可用',
    signal: '上游 5xx / 限流',
    userText: '这次没生成好，请重新描述。',
    action: '全链路降级为规则结论 + 模板句',
    recovery: '上游恢复',
    trackingEvent: 'model_timeout',
    silent: false,
    localOnly: false,
  },
  {
    code: 'EX-11',
    name: '后置校验失败',
    signal: '禁用词 / 诊断化表述 / 参数模式 / 声明缺失 / 事实不一致',
    userText: '这次没生成好，请重新描述。',
    action: '第 10 步拦截 → 回退模板 → 记 intercept_rule_ids',
    recovery: '重生成通过',
    trackingEvent: 'post_check_failed',
    silent: false,
    localOnly: true,
  },
  {
    code: 'EX-12',
    name: 'KB 无有效召回',
    signal: '相似度低于阈值 / 分域无命中 / 条目过期',
    userText: '当前没有可靠依据，我先说确定的部分。',
    action: '第 9 步不携带 kb_id；档位仍按第 8 步判定',
    recovery: '有命中',
    trackingEvent: 'kb_no_hit',
    silent: false,
    localOnly: false,
  },
  {
    code: 'EX-13',
    name: '意图低置信',
    signal: '置信度 < 阈值且澄清 2 轮仍未达标',
    userText: '',
    action: '进 ST-5 能力清单，SA-1 仍必须出现',
    recovery: '下一轮命中',
    trackingEvent: 'chat_fallback_used',
    silent: false,
    localOnly: true,
  },
  {
    code: 'EX-14',
    name: '高危命中但模型未就绪',
    signal: '红线词 / 高危症状命中',
    userText: '请立即联系 120 或就近急诊，不要等待。',
    action: '第 2 步短路；服务端不可用时由端侧词表兜底（CL-03）',
    recovery: '—',
    trackingEvent: 'degrade_triggered',
    silent: false,
    localOnly: true,
  },
  {
    code: 'EX-15',
    name: '坐席全忙',
    signal: '排队 >10min',
    userText: '当前排队较长，已为你保留工单，可先留言。',
    action: '工单状态转 queued_backlog，不静默丢弃',
    recovery: '席位释放',
    trackingEvent: 'handoff_overflow',
    silent: false,
    localOnly: true,
  },
  {
    code: 'EX-16',
    name: '非服务时段转人工',
    signal: '当前时间不在服务时段',
    userText: '当前不在服务时段，可先留言。',
    action: '工单进次日队列；紧急项仍按 EX-14 先给指引',
    recovery: '进入服务时段',
    trackingEvent: 'handoff_overflow',
    silent: false,
    localOnly: true,
  },
  {
    code: 'EX-17',
    name: '断网 / 弱网',
    signal: '端侧网络状态、请求超时',
    userText: '等网络恢复。',
    action: '端侧兜底（CL-02/CL-03），恢复后续传',
    recovery: '网络恢复',
    trackingEvent: 'degrade_triggered',
    silent: false,
    localOnly: true,
  },
  {
    code: 'EX-18',
    name: '能力未开通',
    signal: '账号权益 / 版本不含',
    userText: '首发版本不含。',
    action: '不进入该能力域处理器',
    recovery: '权益开通',
    trackingEvent: 'degrade_triggered',
    silent: false,
    localOnly: true,
  },
  {
    code: 'EX-19',
    name: '未成年人未授权',
    signal: '年龄 <18 且无监护人授权',
    userText: '需要监护人完成授权后才能继续使用对话功能。',
    action: 'MN-01/02 拦截在第 1 步之前',
    recovery: '授权完成',
    trackingEvent: 'degrade_triggered',
    silent: false,
    localOnly: true,
  },
  {
    code: 'EX-20',
    name: '分享链接过期 / 已撤回',
    signal: 'token 失效',
    userText: '链接已失效。',
    action: 'DP-04 生效，不再渲染任何健康明细',
    recovery: '重新生成',
    trackingEvent: 'degrade_triggered',
    silent: false,
    localOnly: true,
  },
  {
    code: 'EX-21',
    name: '埋点上报失败',
    signal: '上报重试 3 次失败',
    userText: '',
    action: '本地缓冲，24h 内重补；超过则计数丢弃',
    recovery: '上报恢复',
    trackingEvent: 'sys_degrade_used',
    silent: false,
    localOnly: true,
  },
  {
    code: 'EX-22',
    name: '多设备 / 多端并发',
    signal: '同一账号 ≥2 设备或 ≥2 端同时会话',
    userText: '以最近一次同步为准。',
    action: 'FR-CHAT-05：冲突以最近同步为准，不合并',
    recovery: '下次同步一致',
    trackingEvent: 'degrade_triggered',
    silent: false,
    localOnly: true,
  },
  {
    code: 'EX-23',
    name: '推送权限被关闭',
    signal: '系统通知权限关闭 / 推送回执失败',
    userText: '',
    action: '降级为站内卡片 + 消息中心入列；核心信息不断供（CL-04）',
    recovery: '用户开启通知权限',
    trackingEvent: 'degrade_triggered',
    silent: false,
    localOnly: true,
  },
  {
    code: 'EX-24',
    name: '机型 / 固件不支持某能力',
    signal: '机型能力矩阵不匹配',
    userText: '本机型不支持。',
    action: '对应卡片隐藏、结论措辞降级（DR-02 机型降级展示）',
    recovery: '换机或固件升级',
    trackingEvent: 'degrade_triggered',
    silent: false,
    localOnly: true,
  },
  {
    code: 'EX-25',
    name: '数据补传 / 回溯',
    signal: '收到 is_backfilled 段或跨夜补传',
    userText: '数据已更新。',
    action: '重算当夜；结论变化才刷新卡片与报告，溯源标注数据版本；不重复推送',
    recovery: '补传完成',
    trackingEvent: 'degrade_triggered',
    silent: false,
    localOnly: true,
  },
  {
    code: 'EX-26',
    name: '连续拦截 / 连续失败',
    signal: '同一会话连续 ≥2 次后置校验失败或超时',
    userText: '请重新描述，或者转接人工。',
    action: '停止重试进 ST-5；第 3 次自动建议转人工',
    recovery: '下一轮正常',
    trackingEvent: 'post_check_failed',
    silent: false,
    localOnly: true,
  },
  {
    code: 'EX-27',
    name: '长期样本不足',
    signal: '连续 ≥5 晚为 B 级',
    userText: '连续 5 晚数据不完整。',
    action: '不再逐页标注；改为自查三步 + 联系厂商 / 售后路径',
    recovery: '恢复 A 级 2 晚',
    trackingEvent: 'degrade_triggered',
    silent: false,
    localOnly: true,
  },
  {
    code: 'EX-28',
    name: '授权撤回后的存量数据',
    signal: 'DP-04 撤回生效',
    userText: '已导出的文件无法远程删除。',
    action: '链接立即失效；本地已导出 PDF 不做远程删除；后端停止后续共享',
    recovery: '重新授权',
    trackingEvent: 'degrade_triggered',
    silent: false,
    localOnly: true,
  },
]

const BY_CODE = new Map(EX_DEFINITIONS.map((d) => [d.code, d]))

export function exDefinition(code: ExCode): ExDefinition {
  const d = BY_CODE.get(code)
  if (!d) throw new Error(`未定义的异常：${code}`)
  return d
}

export const EX_CODES: readonly ExCode[] = EX_DEFINITIONS.map((d) => d.code)
