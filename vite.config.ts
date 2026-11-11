import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { execSync } from 'node:child_process'

// 托管环境会注入 PORT，必须严格监听该端口且绑定 0.0.0.0 才能被反向代理访问；
// 本地开发只监听回环地址，避免暴露到局域网
const ENV_PORT = Number((globalThis as any).process?.env?.PORT)
const PORT = ENV_PORT || 5173
const HOST = ENV_PORT ? '0.0.0.0' : '127.0.0.1'

// 构建时把 git commit 与构建时间注入产物，线上校验脚本可读取 window.__BUILD__ 判断已部署版本
function resolveCommit(): string {
  try {
    return execSync('git rev-parse HEAD').toString().trim()
  } catch {
    return 'unknown'
  }
}
const COMMIT = resolveCommit()
const BUILD_TIME = new Date().toISOString()

export default defineConfig({
  plugins: [react()],
  define: {
    __COMMIT__: JSON.stringify(COMMIT),
    __BUILD_TIME__: JSON.stringify(BUILD_TIME),
  },
  server: { host: HOST, allowedHosts: true, port: PORT, strictPort: true },
  preview: { host: HOST, allowedHosts: true, port: PORT, strictPort: true },
})
