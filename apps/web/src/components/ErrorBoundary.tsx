import { Component, type ReactNode } from 'react';
import { loadLatestApp } from '../lib/refresh';

/** Instead of a blank screen when a page breaks, say so and offer a reload. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.error(error);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="flex min-h-[60vh] items-center justify-center p-6">
        <div className="card max-w-sm text-center">
          <h1 className="text-lg font-semibold">This page did not load properly</h1>
          <p className="mt-1 text-sm text-slate-500">Reload to try again. If it keeps happening, send a screenshot of this box to the SchoolBridge team.</p>
          <button className="btn-primary mt-4 w-full" onClick={() => void loadLatestApp()}>
            Reload
          </button>
          <p className="mt-3 break-words text-[11px] text-slate-400">{this.state.error.message}</p>
        </div>
      </div>
    );
  }
}
