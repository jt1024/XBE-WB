/// <reference types="vite/client" />

// 由 vite.config.ts 的 define 在构建期注入，用于线上校验已部署版本
declare const __COMMIT__: string
declare const __BUILD_TIME__: string

interface Window {
  __BUILD__?: { commit: string; time: string }
}
