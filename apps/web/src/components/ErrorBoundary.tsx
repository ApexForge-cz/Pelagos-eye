import { Component, type ReactNode } from 'react'

interface ErrorBoundaryProps {
  children: ReactNode
  title?: string
  description?: string
  fallbackActionLabel?: string
  onFallbackAction?: () => void
}

interface ErrorBoundaryState {
  hasError: boolean
  errorMessage: string | null
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, errorMessage: null }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error.message || '前端渲染组件发生未预期异常',
    }
  }

  private handleReset = () => {
    this.setState({ hasError: false, errorMessage: null })
    if (this.props.onFallbackAction) {
      this.props.onFallbackAction()
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <section className="error-boundary-card" role="alert">
          <h3>{this.props.title ?? 'OceanScope 视图发生渲染异常'}</h3>
          <p>
            {this.props.description ??
              '为防止界面白屏或展示不完整数据，已安全隔离该视图模块。原始数据与服务端状态不受影响。'}
          </p>
          {this.state.errorMessage && (
            <p className="error-boundary-detail">{this.state.errorMessage}</p>
          )}
          <div className="error-boundary-actions">
            <button type="button" className="primary-pill" onClick={this.handleReset}>
              {this.props.fallbackActionLabel ?? '重试加载视图'}
            </button>
            <button
              type="button"
              className="secondary-button"
              onClick={() => window.location.reload()}
            >
              刷新整个工作台
            </button>
          </div>
        </section>
      )
    }

    return this.props.children
  }
}
