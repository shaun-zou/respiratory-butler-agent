/**
 * BE-07 生活方式接口公共错误映射。
 *
 * 只回显稳定的错误码与校验消息；未预期错误不返回内部堆栈或用户自由文本，避免日志外泄。
 */

import { NextResponse } from 'next/server'
import { LifestyleServiceError } from '@/lib/lifestyle/errors'

export function lifestyleErrorResponse(error: unknown): NextResponse {
  if (error instanceof LifestyleServiceError) {
    return NextResponse.json({ error: error.code, message: error.message }, { status: error.status })
  }
  return NextResponse.json({ error: 'internal_error' }, { status: 500 })
}
