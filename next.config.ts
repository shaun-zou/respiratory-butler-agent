import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  reactStrictMode: true,
  typescript: {
    ignoreBuildErrors: false,
  },
  // PGlite 依赖原生 node:fs（路径参数接受 URL），打进服务端 bundle 会失效，必须保持外部依赖
  serverExternalPackages: ['@electric-sql/pglite'],
}

export default nextConfig
