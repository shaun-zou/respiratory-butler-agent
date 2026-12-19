/**
 * 首次选择落库的客户端调用（AC-33）。
 *
 * cookie 先写（首屏立即可读），再同步落库；写库失败不阻断演示，
 * 但会保留 cookie，下一次进入仍能按同一分群分流。
 */

import type { DeviceChoice } from '@/lib/setup/first-run'

export const COHORT_ENDPOINT = '/api/setup/cohort'

export async function persistCohortChoice(choice: DeviceChoice): Promise<void> {
  try {
    await fetch(COHORT_ENDPOINT, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ choice }),
      keepalive: true,
    })
  } catch {
    // 本地演示允许写库失败：cookie 已写入，分流不回退
  }
}
