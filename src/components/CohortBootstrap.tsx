'use client'

/**
 * 分流引导上下文（根 layout 注入）。
 *
 * cookie 与设备绑定在服务端读取后下发，首页首屏即可确定分群，
 * 避免先渲染默认态再被 localStorage 纠正造成的闪烁。
 */

import { createContext, useContext, type ReactNode } from 'react'
import type { Cohort } from '@/lib/tracking/events'

export interface CohortBootstrap {
  /** 首次选择 cookie 原值：has / none / 空 */
  cookie: string | null
  /** 已落库的 users.cohort；cookie 丢失时兜底 PB-3（AC-33） */
  persistedCohort: Cohort | null
  deviceBound: boolean
  deviceAgeDays: number | null
  /** 演示环境是否允许 ?firstRun=1 强制三态门 */
  demoFirstRun: boolean
  /** 演示环境是否允许 ?demo=lapse 注入流失信号（生产忽略） */
  demoLapse: boolean
}

const CohortBootstrapContext = createContext<CohortBootstrap>({
  cookie: null,
  persistedCohort: null,
  deviceBound: false,
  deviceAgeDays: null,
  demoFirstRun: false,
  demoLapse: false,
})

export function CohortBootstrapProvider({
  value,
  children,
}: {
  value: CohortBootstrap
  children: ReactNode
}) {
  return (
    <CohortBootstrapContext.Provider value={value}>{children}</CohortBootstrapContext.Provider>
  )
}

export function useCohortBootstrap(): CohortBootstrap {
  return useContext(CohortBootstrapContext)
}
