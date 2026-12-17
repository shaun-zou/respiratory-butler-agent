import type { Metadata } from 'next'
import { cookies } from 'next/headers'
import { CohortBootstrapProvider } from '@/components/CohortBootstrap'
import { COHORT_COOKIE, demoFirstRunEnabled } from '@/lib/setup/first-run'
import { loadDeviceBinding } from '@/lib/setup/device-binding'
import './globals.css'

export const metadata: Metadata = {
  title: '呼吸健康私人管家',
  description: 'AI 健康管理助手（Phase 1 本机自测版）',
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // 服务端读取首次选择 cookie 与设备绑定，首屏即可确定分群，避免闪烁
  const cookie = (await cookies()).get(COHORT_COOKIE)?.value ?? null
  const binding = await loadDeviceBinding()
  const demoFirstRun = demoFirstRunEnabled(process.env)

  return (
    <html lang="zh-CN">
      <body className="min-h-dvh bg-canvas font-sans text-body text-ink-900 antialiased">
        <CohortBootstrapProvider
          value={{
            cookie,
            deviceBound: binding.deviceBound,
            deviceAgeDays: binding.deviceAgeDays,
            demoFirstRun,
          }}
        >
          {children}
        </CohortBootstrapProvider>
      </body>
    </html>
  )
}
