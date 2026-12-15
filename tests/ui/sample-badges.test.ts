/**
 * 示例数据标注覆盖（用户已拍板：示例/占位数据统一标「示例数据，待审核」）。
 *
 * 覆盖三类展示位置：
 * 1) 阈值/基线相关（指标详情的个体基线）；
 * 2) 知识库条目（结论溯源依据列表、术语卡）；
 * 3) 种子数据（首页摘要、晨间摘要、周报、复诊材料）。
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { SAMPLE_DATA_LABEL } from '@/components/PlaceholderBadge'

function source(path: string): string {
  return readFileSync(join(process.cwd(), 'src/app', path), 'utf8')
}

describe('示例数据标注', () => {
  it('文案统一为「示例数据，待审核」', () => {
    expect(SAMPLE_DATA_LABEL).toBe('示例数据，待审核')
  })

  it('阈值/基线：指标详情的个体基线带标注', () => {
    expect(source('reports/metric/page.tsx')).toMatch(/个体基线[\s\S]{0,120}<PlaceholderBadge/)
  })

  it('知识库：溯源依据列表带标注', () => {
    expect(source('reports/trace/page.tsx')).toMatch(/依据条目[\s\S]{0,160}<PlaceholderBadge/)
  })

  it('知识库：指标详情术语卡带标注', () => {
    expect(source('reports/metric/page.tsx')).toMatch(/术语卡[\s\S]{0,120}<PlaceholderBadge/)
  })

  it('种子数据：首页、晨间摘要、周报、复诊材料均带标注', () => {
    for (const page of [
      'page.tsx',
      'reports/morning/page.tsx',
      'reports/page.tsx',
      'reports/visit-pack/page.tsx',
    ]) {
      expect(source(page), `${page} 缺少示例数据标注`).toContain('<PlaceholderBadge')
    }
  })
})
