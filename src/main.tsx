import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './ui.css'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)

// 开发期自检钩子：用于验证评测返回的 XML 解析，生产构建会被剔除
if (import.meta.env.DEV) {
  import('./ise').then((m) => {
    ;(window as any).__ise = m
  })
}
