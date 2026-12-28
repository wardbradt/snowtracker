import { Component, Suspense, type ReactNode } from 'react';
import { Snowflake } from 'lucide-react';

interface PageBoundaryProps {
  children: ReactNode;
  /** Set for dialogs, which are shown and closed on top of the page. */
  onClose?: () => void;
}

/**
 * Shows a spinner while a page's code loads, and a message instead of a blank screen when it cannot be
 * loaded (offline, or replaced by a newer version) or fails while it runs.
 */
export class PageBoundary extends Component<PageBoundaryProps, { failed: boolean; noWebGl: boolean }> {
  state = { failed: false, noWebGl: false };

  static getDerivedStateFromError(error: unknown) {
    return { failed: true, noWebGl: /webgl|GPUInit/i.test(String(error)) };
  }

  render() {
    const { children, onClose } = this.props;
    const frame = onClose ? 'fixed inset-0 z-50 flex flex-col items-center justify-center bg-slate-950/90 p-6' : 'px-4 py-16';
    if (!this.state.failed) {
      return (
        <Suspense
          fallback={
            <div role="status" aria-label="Loading" className={`${frame} text-center`}>
              <Snowflake className="w-8 h-8 text-sky-400 animate-spin mx-auto" />
            </div>
          }
        >
          {children}
        </Suspense>
      );
    }
    return (
      <div role="alert" className={`${frame} text-center`}>
        <h2 className="text-base font-bold text-white">This page could not be opened</h2>
        <p className="text-sm text-slate-300 mt-1">
          {this.state.noWebGl
            ? 'This browser cannot draw the map, because WebGL2 is turned off or missing. Try another browser.'
            : navigator.onLine
            ? 'WardSnow may have been updated since you opened it.'
            : 'You are offline and it has not been saved yet.'}
        </p>
        <div className="mt-4 flex justify-center gap-2">
          <button
            onClick={() => window.location.reload()}
            className="px-4 py-2 rounded-xl bg-sky-500 text-slate-950 font-semibold text-sm cursor-pointer"
          >
            Reload
          </button>
          {onClose && (
            <button onClick={onClose} className="px-4 py-2 rounded-xl bg-slate-800 text-white text-sm cursor-pointer">
              Close
            </button>
          )}
        </div>
      </div>
    );
  }
}
