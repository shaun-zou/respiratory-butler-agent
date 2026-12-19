import type { Metadata } from 'next'
import { cookies } from 'next/headers'
import { CohortBootstrapProvider } from '@/components/CohortBootstrap'
import { COHORT_COOKIE, demoFirstRunEnabled } from '@/lib/setup/first-run'
import { demoLapseEnabled } from '@/lib/setup/demo-lapse'
import { loadDeviceBinding } from '@/lib/setup/device-binding'
import { loadPersistedCohort } from '@/lib/setup/cohort-store'
import './globals.css'

export const metadata: Metadata = {
  title: '呼吸健康私人管家',
  description: 'AI 健康管理助手（当前演示版本）',
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // 服务端读取首次选择 cookie、设备绑定与已落库分群，首屏即可确定分群，避免闪烁
  const cookie = (await cookies()).get(COHORT_COOKIE)?.value ?? null
  const [binding, persistedCohort] = await Promise.all([loadDeviceBinding(), loadPersistedCohort()])
  const demoFirstRun = demoFirstRunEnabled(process.env)
  const demoLapse = demoLapseEnabled(process.env)

  return (
    <html lang="zh-CN">
      <body className="min-h-dvh bg-canvas font-sans text-body text-ink-900 antialiased">
        <CohortBootstrapProvider
          value={{
            cookie,
            persistedCohort,
            deviceBound: binding.deviceBound,
            deviceAgeDays: binding.deviceAgeDays,
            demoFirstRun,
            demoLapse,
          }}
        >
          {children}
        </CohortBootstrapProvider>
      </body>
    </html>
  )
}
