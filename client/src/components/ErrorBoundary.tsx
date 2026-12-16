import { Component, type ReactNode } from 'react';

/** Keeps a crash in one screen from blanking the whole app. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error) { console.error(error); }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="error-box">
        <h2>Bir şeyler ters gitti</h2>
        <p className="muted">{this.state.error.message}</p>
        <button className="btn" onClick={() => location.reload()}>Sayfayı yenile</button>
      </div>
    );
  }
}
