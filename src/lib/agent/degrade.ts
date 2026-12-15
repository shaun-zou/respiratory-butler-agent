/**
 * 降级链路（T3-7，AC-21）。
 *
 * 四类降级：LLM / RAG / 意图 / 数据。
 * 任一降级不得断供、不得弹全局报错、必须给下一步动作。
 */

export type DegradeKind = 'LLM' | 'RAG' | 'INTENT' | 'DATA'

export const DEGRADE_KINDS: readonly DegradeKind[] = ['LLM', 'RAG', 'INTENT', 'DATA']

export interface DegradeInput {
  kind: DegradeKind
  /** 失败原因（可选，仅留痕） */
  error?: Error | string
  /** 用户当前输入 */
  userText?: string
}

const FALLBACKS: Record<DegradeKind, string> = {
  LLM: '这次没生成好，我换个说法。你可以直接问我昨晚的数据，或转接人工。',
  RAG: '当前没有可靠依据，我先说确定的部分。需要的话我可以转接人工。',
  INTENT: '我没听清你的意思。换个说法试试，或从下面的能力清单选一个。',
  DATA: '昨夜数据还没传上来，多半是设备或网络的问题。查一下电源与管路，或联系服务商。',
}

export interface DegradeOutput {
  text: string
  kind: DegradeKind
  /** 是否触发降级（始终为 true） */
  fallback: true
  /** 是否建议转人工 */
  suggestHandoff: boolean
  /** 下一步动作 */
  nextActions: string[]
}

export function degrade(input: DegradeInput): DegradeOutput {
  const text = FALLBACKS[input.kind]
  return {
    text,
    kind: input.kind,
    fallback: true,
    suggestHandoff: input.kind === 'LLM' || input.kind === 'RAG',
    nextActions: nextActionsFor(input.kind),
  }
}

function nextActionsFor(kind: DegradeKind): string[] {
  switch (kind) {
    case 'LLM':
      return ['换个说法', '转接人工']
    case 'RAG':
      return ['换个问法', '转接人工']
    case 'INTENT':
      return ['换个说法', '查看能力清单']
    case 'DATA':
      return ['查电源与管路', '查蓝牙或网络', '联系服务商']
  }
}

/** 校验降级输出符合 AC-21：不断供、不报错、给下一步 */
export function validateDegradeOutput(out: DegradeOutput): { ok: boolean; problems: string[] } {
  const problems: string[] = []
  if (out.text.length === 0) problems.push('降级输出为空（断供）')
  if (out.nextActions.length === 0) problems.push('未给下一步动作')
  if (out.text.includes('出错') || out.text.includes('崩溃')) problems.push('含全局报错措辞')
  return { ok: problems.length === 0, problems }
}
