import { Component } from 'react';

export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null, errorInfo: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    this.setState({ errorInfo });
    if (typeof window !== 'undefined') {
      console.error('[ErrorBoundary]', error, errorInfo);
    }
  }

  handleReload = () => {
    this.setState({ hasError: false, error: null, errorInfo: null });
    if (typeof window !== 'undefined') window.location.reload();
  };

  handleReset = () => {
    this.setState({ hasError: false, error: null, errorInfo: null });
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#0b0f17] flex items-center justify-center p-4">
          <div className="bg-[#0f1521] rounded-lg border border-white/[0.08] p-6 max-w-md w-full text-center">
            <div className="w-10 h-10 mx-auto mb-4 rounded-md border border-[#ff8189]/30 bg-[#ff8189]/10 flex items-center justify-center">
              <svg className="w-5 h-5 text-[#ff8189]" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4c-.77-.833-1.964-.833-2.732 0L4.082 16.5c-.77.833.192 2.5 1.732 2.5z" />
              </svg>
            </div>
            <h2 className="text-[16px] font-semibold text-[#f8fafc] mb-1.5">Something went wrong</h2>
            <p className="text-[13px] text-[#7c8ca1] mb-5">
              {this.state.error?.message || 'An unexpected error occurred'}
            </p>
            <div className="flex gap-2.5 justify-center">
              <button
                type="button"
                onClick={this.handleReset}
                className="btn-workspace btn-secondary"
              >
                Try Again
              </button>
              <button
                type="button"
                onClick={this.handleReload}
                className="btn-workspace btn-primary"
              >
                Reload Page
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
