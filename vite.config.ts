import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// 托管环境会注入 PORT，必须严格监听该端口且绑定 0.0.0.0 才能被反向代理访问；
// 本地开发只监听回环地址，避免暴露到局域网
const ENV_PORT = Number((globalThis as any).process?.env?.PORT)
const PORT = ENV_PORT || 5173
const HOST = ENV_PORT ? '0.0.0.0' : '127.0.0.1'

export default defineConfig({
  plugins: [react()],
  server: { host: HOST, allowedHosts: true, port: PORT, strictPort: true },
  preview: { host: HOST, allowedHosts: true, port: PORT, strictPort: true },
})
