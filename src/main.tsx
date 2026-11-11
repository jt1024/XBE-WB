import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import { ErrorBoundary } from './ErrorBoundary'
import './ui.css'

// 暴露构建清单，供线上校验脚本读取已部署的 commit / 构建时间
;(window as any).__BUILD__ = { commit: __COMMIT__, time: __BUILD_TIME__ }

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>,
)

// 开发期自检钩子：用于验证评测返回的 XML 解析，生产构建会被剔除
if (import.meta.env.DEV) {
  import('./ise').then((m) => {
    ;(window as any).__ise = m
  })
}
