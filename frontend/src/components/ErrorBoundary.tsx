import { Component, type ReactNode } from "react";

const RELOADED_AT = "blf_reload_at";

/**
 * Reloads the page to pick up the files of a newly published version. At most once in 30 seconds, so a file that
 * is really missing cannot loop. Returns false when it did not reload.
 */
export function reloadForNewVersion(): boolean {
  try {
    if (!navigator.onLine || Date.now() - Number(sessionStorage.getItem(RELOADED_AT) || 0) < 30_000) return false;
    sessionStorage.setItem(RELOADED_AT, String(Date.now()));
  } catch { return false; }
  window.location.reload();
  return true;
}

/** Without this, one error while drawing a screen leaves a blank page. */
export default class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: unknown) { console.error(error); }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 px-6 text-center" role="alert">
        <p className="text-base font-semibold text-forest-950">Something went wrong on this screen.</p>
        <p className="max-w-sm text-sm text-forest-950/70">Your saved data is safe. Reload the page to continue.</p>
        <button type="button" onClick={() => window.location.reload()} className="rounded-full bg-forest-950 px-5 py-2.5 text-sm font-semibold text-gold-200">
          Reload
        </button>
      </div>
    );
  }
}
