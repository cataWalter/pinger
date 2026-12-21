import { Component, type ErrorInfo, type ReactNode } from 'react'
import { AlertTriangle, RotateCcw } from 'lucide-react'
import { i18n } from './i18n'

type ErrorBoundaryProps = {
  children: ReactNode
  title?: string
  description?: string
  compact?: boolean
  resetKey?: string | number | null
}

type ErrorBoundaryState = {
  error: Error | null
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Pinger UI boundary caught an error:', error, info.componentStack)
  }

  componentDidUpdate(previousProps: ErrorBoundaryProps) {
    if (this.state.error && previousProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null })
    }
  }

  private handleReset = () => {
    this.setState({ error: null })
  }

  private handleReload = () => {
    window.location.reload()
  }

  render() {
    if (!this.state.error) return this.props.children

    const title = this.props.title ?? i18n.t('boundary.defaultTitle')
    const description = this.props.description ?? (this.state.error.message || i18n.t('boundary.defaultDescription'))

    if (this.props.compact) {
      return (
        <section className="error-boundary-panel" role="alert">
          <div className="error-boundary-header">
            <AlertTriangle size={18} aria-hidden="true" />
            <strong>{title}</strong>
          </div>
          <p className="error-boundary-detail">{description}</p>
          <div className="error-boundary-actions">
            <button className="secondary-button" type="button" onClick={this.handleReset}>
              <RotateCcw size={14} aria-hidden="true" />{i18n.t('boundary.tryAgain')}
            </button>
          </div>
        </section>
      )
    }

    return (
      <main className="error-boundary-screen" role="alert">
        <section className="error-boundary-card">
          <div className="error-boundary-header">
            <AlertTriangle size={22} aria-hidden="true" />
            <h1>{title}</h1>
          </div>
          <p className="error-boundary-detail">{description}</p>
          <div className="error-boundary-actions">
            <button className="primary-button" type="button" onClick={this.handleReset}>
              <RotateCcw size={15} aria-hidden="true" />{i18n.t('boundary.tryAgain')}
            </button>
            <button className="secondary-button" type="button" onClick={this.handleReload}>
              {i18n.t('boundary.reloadApp')}
            </button>
          </div>
        </section>
      </main>
    )
  }
}
