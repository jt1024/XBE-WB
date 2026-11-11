import React from 'react'

interface State {
  hasError: boolean
  message: string
}

/**
 * 全局错误边界：任何子组件渲染期抛错都不会让整页白屏，
 * 而是展示可恢复提示（刷新 / 导出数据备份），并保留控制台错误堆栈。
 */
export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { hasError: false, message: '' }

  static getDerivedStateFromError(error: unknown): State {
    return { hasError: true, message: error instanceof Error ? error.message : String(error) }
  }

  componentDidCatch(error: unknown, info: unknown) {
    // 仅本地日志，不向外上报（隐私 / 离线优先）
    console.error('[ErrorBoundary]', error, info)
  }

  render() {
    if (!this.state.hasError) return this.props.children
    return (
      <div
        style={{
          maxWidth: 560,
          margin: '8vh auto',
          padding: 24,
          textAlign: 'center',
          fontFamily: 'system-ui, sans-serif',
          color: '#333',
        }}
      >
        <h2 style={{ marginBottom: 12 }}>页面出了点问题</h2>
        <p style={{ color: '#666', lineHeight: 1.6 }}>
          已记录错误。请先刷新页面重试；如果反复出现，请在家长后台导出数据备份，再联系技术支持。
        </p>
        <pre
          style={{
            textAlign: 'left',
            background: '#f5f5f5',
            padding: 12,
            borderRadius: 8,
            overflow: 'auto',
            fontSize: 12,
            color: '#b00',
            marginTop: 16,
          }}
        >
          {this.state.message}
        </pre>
        <button
          onClick={() => window.location.reload()}
          style={{
            marginTop: 16,
            padding: '10px 24px',
            fontSize: 15,
            borderRadius: 8,
            border: 'none',
            background: '#4c8bf5',
            color: '#fff',
            cursor: 'pointer',
          }}
        >
          刷新页面
        </button>
      </div>
    )
  }
}
