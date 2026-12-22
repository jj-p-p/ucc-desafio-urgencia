import { Component, type ReactNode } from 'react';
import { CRASHED } from '../lib/texts.ts';
import { ErrorState } from './pieces.tsx';

/** A screen that breaks says so and offers the way out: never an empty one. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="opening">
        <ErrorState message={CRASHED} onRetry={() => location.reload()} />
      </main>
    );
  }
}
