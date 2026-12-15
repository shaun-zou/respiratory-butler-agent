import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // 部署包（Docker）：输出自包含 server.js，镜像只装运行产物
  output: 'standalone',
  typescript: {
    ignoreBuildErrors: false,
  },
  // PGlite 依赖原生 node:fs（路径参数接受 URL），打进服务端 bundle 会失效，必须保持外部依赖；
  // pg 带可选原生模块（pg-native）与动态 require，同样保持外部依赖。
  serverExternalPackages: ['@electric-sql/pglite', 'pg'],
}

export default nextConfig
