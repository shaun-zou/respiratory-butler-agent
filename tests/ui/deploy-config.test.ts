/**
 * 发布配置回归（v0.2.2 修复项，防回退）。
 *
 * 1) 时区口径：容器必须按 Asia/Shanghai 判定夜间（23:00–06:00），否则 UTC 容器会把白天
 *    误判为夜间并把首页/晨报/复诊材料 307 到 /chat?night=1（用户实测）。
 * 2) lockfile 完备性：embedded-postgres 的可选平台包必须全部进入 package-lock.json，
 *    否则 Windows 上 npm ci 报「缺 @embedded-postgres/darwin-*」而无法安装依赖。
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

function read(path: string): string {
  return readFileSync(join(process.cwd(), path), 'utf8')
}

describe('Docker 时区口径', () => {
  it('Dockerfile 固定 TZ=Asia/Shanghai 并安装 tzdata', () => {
    const dockerfile = read('Dockerfile')
    expect(dockerfile).toContain('ENV TZ=Asia/Shanghai')
    expect(dockerfile).toContain('tzdata')
  })

  it('compose 把 TZ 传给 app 容器，且 APP_NOW 默认为空', () => {
    const compose = read('docker-compose.yml')
    expect(compose).toContain('TZ: ${TZ:-Asia/Shanghai}')
    expect(compose).toContain('APP_NOW: ${APP_NOW:-}')
  })

  it('.env.example 给出 TZ 且 APP_NOW 保持注释（默认不写死时间）', () => {
    const env = read('.env.example')
    expect(env).toMatch(/^TZ=Asia\/Shanghai$/m)
    expect(env).toMatch(/^# APP_NOW=/m)
    expect(env).not.toMatch(/^APP_NOW=/m)
  })
})

describe('lockfile 平台可选依赖', () => {
  const lock = JSON.parse(read('package-lock.json')) as {
    packages: Record<string, { version?: string; integrity?: string; optionalDependencies?: Record<string, string> }>
  }

  it('embedded-postgres 的每个可选平台包都有 lock 条目（含 darwin/win32）', () => {
    const wrapper = lock.packages['node_modules/embedded-postgres']
    expect(wrapper, '缺少 embedded-postgres 条目').toBeTruthy()
    const optional = wrapper?.optionalDependencies ?? {}
    const platforms = Object.keys(optional)
    expect(platforms.length).toBeGreaterThan(0)
    for (const name of platforms) {
      const entry = lock.packages[`node_modules/${name}`]
      expect(entry, `lock 缺少平台包 ${name}（Windows npm ci 会报缺包）`).toBeTruthy()
      expect(entry?.version, `${name} 缺少版本`).toBeTruthy()
      expect(entry?.integrity, `${name} 缺少 integrity`).toBeTruthy()
    }
    expect(platforms.some((n) => n.includes('darwin-arm64'))).toBe(true)
    expect(platforms.some((n) => n.includes('darwin-x64'))).toBe(true)
  })

  it('embedded-postgres 固定在 18.4.0-beta.17（18.7 未发布 darwin 包）', () => {
    const pkg = JSON.parse(read('package.json')) as { devDependencies: Record<string, string> }
    expect(pkg.devDependencies['embedded-postgres']).toBe('18.4.0-beta.17')
    expect(lock.packages['node_modules/embedded-postgres']?.version).toBe('18.4.0-beta.17')
  })
})
