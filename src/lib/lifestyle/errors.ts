/**
 * BE-07：生活方式服务错误类型。
 *
 * 路由按 `status` 映射 HTTP；错误消息只描述校验/状态事实，不包含用户自由文本，避免日志外泄。
 */

export type LifestyleErrorCode =
  | 'invalid_input'
  | 'plan_not_found'
  | 'task_not_found'
  | 'plan_ended_frozen'
  | 'locked_task_dropped'
  | 'task_limit_exceeded'
  | 'no_primary_factor'

export class LifestyleServiceError extends Error {
  constructor(
    message: string,
    readonly code: LifestyleErrorCode,
    readonly status: number,
  ) {
    super(message)
    this.name = 'LifestyleServiceError'
  }
}

export function invalidInput(message: string): LifestyleServiceError {
  return new LifestyleServiceError(message, 'invalid_input', 400)
}

export function planNotFound(): LifestyleServiceError {
  return new LifestyleServiceError('周计划不存在', 'plan_not_found', 404)
}

export function taskNotFound(): LifestyleServiceError {
  return new LifestyleServiceError('微任务不存在', 'task_not_found', 404)
}

export function planEndedFrozen(): LifestyleServiceError {
  return new LifestyleServiceError('已结束的计划已冻结，不能修改内容、任务或状态', 'plan_ended_frozen', 409)
}

export function lockedTaskDropped(): LifestyleServiceError {
  return new LifestyleServiceError(
    '用户锁定的微任务必须显式带入新版本，否则不得改版',
    'locked_task_dropped',
    409,
  )
}

export function taskLimitExceeded(count: number): LifestyleServiceError {
  return new LifestyleServiceError(
    `周计划微任务不能超过 3 个（含锁定的微任务），当前 ${count} 个`,
    'task_limit_exceeded',
    400,
  )
}
