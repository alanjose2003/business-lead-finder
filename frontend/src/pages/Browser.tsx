import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, ArrowRight, Download, Home, Globe, Loader2, Lock, MonitorSmartphone, Plus, RefreshCw, ShieldAlert, WifiOff, X } from "lucide-react";
import clsx from "clsx";
import { Button, EmptyState } from "../components/ui";
import { desktop, type BrowserState, type BrowserTab } from "../lib/desktop";

const DOWNLOAD_URL = /^https:\/\//.test(import.meta.env.VITE_DESKTOP_DOWNLOAD_URL ?? "") ? import.meta.env.VITE_DESKTOP_DOWNLOAD_URL : "";

const BOOKMARKS = [
  { label: "Google", url: "https://www.google.com/" },
  { label: "WhatsApp Web", url: "https://web.whatsapp.com/" },
  { label: "Google Maps", url: "https://www.google.com/maps" },
  { label: "Gmail", url: "https://mail.google.com/" },
];

const iconBtn = "inline-flex h-8 w-8 items-center justify-center rounded-full text-ink-600 transition-colors hover:bg-ink-100 disabled:cursor-default disabled:text-ink-300 disabled:hover:bg-transparent";

function Favicon({ tab }: { tab: BrowserTab }) {
  if (tab.loading) return <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-gold-500" />;
  if (!tab.favicon) return <Globe className="h-3.5 w-3.5 shrink-0 text-ink-400" />;
  return <img src={tab.favicon} alt="" className="h-3.5 w-3.5 shrink-0" onError={e => { e.currentTarget.style.display = "none"; }} />;
}

/**
 * A tabbed browser inside the desktop app. Every tab is a native view the desktop shell lays over the empty box below
 * (an iframe cannot show most sites); this page reports where the box is and draws the tabs, address bar and controls.
 */
export default function BrowserPage() {
  const api = desktop?.browser;
  const boxRef = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<BrowserState>({ activeId: null, tabs: [] });
  const [addr, setAddr] = useState("");
  const [focused, setFocused] = useState(false);
  const active = state.tabs.find(t => t.id === state.activeId);
  const covered = Boolean(active?.error);

  const place = useCallback(() => {
    const el = boxRef.current;
    if (!api || !el) return;
    const r = el.getBoundingClientRect();
    void api.open({ x: r.left, y: r.top, width: r.width, height: r.height });
  }, [api]);

  useEffect(() => {
    if (!api) return;
    void api.getState().then(setState).catch(() => undefined);
    return api.onState(setState);
  }, [api]);

  useLayoutEffect(() => {
    if (!api) return;
    if (covered) { void api.hide(); return; }
    place();
    let raf = 0;
    const again = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(place); };
    const ro = new ResizeObserver(again);
    if (boxRef.current) ro.observe(boxRef.current);
    window.addEventListener("resize", again);
    window.addEventListener("scroll", again, true);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); window.removeEventListener("resize", again); window.removeEventListener("scroll", again, true); };
  }, [api, covered, place]);

  // Leaving the page hides the tabs but keeps them running, so every page is exactly where you left it.
  useEffect(() => () => { void api?.hide(); }, [api]);

  useEffect(() => { if (!focused) setAddr(active?.url ?? ""); }, [active?.url, active?.id, focused]);

  if (!api) {
    return (
      <div className="card-dark relative overflow-hidden rounded-card border border-forest-700/60 bg-gradient-to-br from-forest-950 via-forest-900 to-forest-800 text-white shadow-card">
        <EmptyState icon={<MonitorSmartphone className="h-5 w-5" />} title="The browser is part of the desktop app"
          message="Websites such as Google and WhatsApp Web cannot be shown inside another web page, so the built-in browser (with WhatsApp Web) runs in the Windows desktop app. Install it, sign in with the same account, and scan the WhatsApp QR code once."
          action={DOWNLOAD_URL
            ? <a href={DOWNLOAD_URL} target="_blank" rel="noopener noreferrer" className="inline-flex h-10 items-center gap-2 rounded-control bg-brand-600 px-4 text-sm font-semibold text-white shadow-card hover:bg-brand-700"><Download className="h-4 w-4" />Download the Desktop App</a>
            : <span className="text-xs text-ink-500">Ask your administrator for the installer.</span>} />
      </div>
    );
  }

  const id = state.activeId;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (id !== null && addr.trim()) void api.go(id, addr);
    (document.activeElement as HTMLElement | null)?.blur();
  };
  const openBookmark = (url: string) => {
    if (url.includes("whatsapp.com")) {
      const existing = state.tabs.find(t => t.url.includes("web.whatsapp.com"));
      if (existing) { void api.activate(existing.id); return; }
      void api.newTab(url);
    } else if (id !== null) void api.go(id, url);
  };
  const lock = active?.secure === "secure"
    ? <span title="Connection Is Secure (HTTPS)"><Lock className="h-3.5 w-3.5 text-success-600" /></span>
    : active?.secure === "insecure"
      ? <span className="flex items-center gap-1 text-[11px] font-medium text-amber-700" title="This Site Does Not Use HTTPS"><ShieldAlert className="h-3.5 w-3.5" />Not Secure</span>
      : <Globe className="h-3.5 w-3.5 text-ink-400" />;

  return (
    <div className="flex h-[calc(100vh-7.5rem)] min-h-[480px] flex-col overflow-hidden rounded-card border border-ink-200 bg-white shadow-card">
      {/* Tab strip */}
      <div className="flex items-end gap-1 bg-ink-100 px-2 pt-2" role="tablist" aria-label="Browser tabs">
        <div className="flex min-w-0 flex-1 items-end gap-0.5 overflow-hidden">
          {state.tabs.map(t => (
            <div
              key={t.id} role="tab" aria-selected={t.id === id} tabIndex={0} onClick={() => void api.activate(t.id)}
              onAuxClick={e => { if (e.button === 1) void api.closeTab(t.id); }}
              onKeyDown={e => { if (e.key === "Enter" || e.key === " ") void api.activate(t.id); }}
              title={t.title}
              className={clsx(
                "group flex h-9 min-w-0 max-w-[220px] flex-1 cursor-default items-center gap-2 rounded-t-lg border-t-2 px-3 text-[13px] transition-colors",
                t.id === id ? "border-gold-500 bg-white font-medium text-ink-900" : "border-transparent text-ink-600 hover:bg-ink-50/70",
              )}
            >
              <Favicon tab={t} />
              <span className="min-w-0 flex-1 truncate">{t.unread > 0 && t.id !== id ? `(${t.unread}) ` : ""}{t.title || "New Tab"}</span>
              <button
                type="button" aria-label={`Close tab ${t.title}`} onClick={e => { e.stopPropagation(); void api.closeTab(t.id); }}
                className="rounded-full p-0.5 text-ink-400 hover:bg-ink-200 hover:text-ink-700"
              ><X className="h-3.5 w-3.5" /></button>
            </div>
          ))}
        </div>
        <button type="button" aria-label="New tab" title="New Tab" onClick={() => void api.newTab()} className={clsx(iconBtn, "mb-1 shrink-0")}><Plus className="h-4 w-4" /></button>
      </div>

      {/* Toolbar */}
      <form onSubmit={submit} className="flex items-center gap-1 border-b border-ink-100 bg-white px-2 py-1.5">
        <button type="button" className={iconBtn} aria-label="Back" title="Back" disabled={!active?.canGoBack} onClick={() => id !== null && void api.back(id)}><ArrowLeft className="h-4 w-4" /></button>
        <button type="button" className={iconBtn} aria-label="Forward" title="Forward" disabled={!active?.canGoForward} onClick={() => id !== null && void api.forward(id)}><ArrowRight className="h-4 w-4" /></button>
        <button type="button" className={iconBtn} aria-label={active?.loading ? "Stop" : "Refresh"} title={active?.loading ? "Stop Loading" : "Refresh"} disabled={id === null}
          onClick={() => id !== null && void (active?.loading ? api.stop(id) : api.reload(id))}>
          {active?.loading ? <X className="h-4 w-4" /> : <RefreshCw className="h-4 w-4" />}
        </button>
        <button type="button" className={iconBtn} aria-label="Home" title="Home (Google)" disabled={id === null} onClick={() => id !== null && void api.home(id)}><Home className="h-4 w-4" /></button>
        <label className="mx-1 flex h-9 min-w-0 flex-1 items-center gap-2 rounded-full border border-transparent bg-ink-100 px-3 transition focus-within:border-brand-500 focus-within:bg-white focus-within:shadow-[0_0_0_3px_rgb(15_85_96/0.12)]">
          {lock}
          <input
            value={addr} onChange={e => setAddr(e.target.value)} onFocus={e => { setFocused(true); e.currentTarget.select(); }} onBlur={() => setFocused(false)}
            spellCheck={false} autoComplete="off" aria-label="Address and search bar" placeholder="Search Google or type a web address"
            className="min-w-0 flex-1 bg-transparent text-sm text-ink-900 outline-none placeholder:text-ink-400"
          />
        </label>
      </form>

      {/* Bookmarks */}
      <div className="flex items-center gap-1 overflow-x-auto border-b border-ink-100 bg-ink-50/60 px-2 py-1" aria-label="Bookmarks">
        {BOOKMARKS.map(b => (
          <button key={b.url} type="button" onClick={() => openBookmark(b.url)}
            className="flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium text-ink-600 transition-colors hover:bg-ink-100">
            <Globe className="h-3 w-3 text-ink-400" />{b.label}
          </button>
        ))}
      </div>

      {/* Loading progress */}
      <div className="h-0.5 shrink-0 bg-transparent" aria-hidden>{active?.loading && <div className="h-full w-full animate-pulse bg-gold-500" />}</div>

      {/* Page area: the native view is placed exactly over this box */}
      <div ref={boxRef} className="min-h-0 flex-1 bg-white">
        {active?.error && (
          <EmptyState icon={<WifiOff className="h-5 w-5" />} title="This Page Could Not Be Loaded"
            message={<>{active.url && <span className="block break-all text-ink-500">{active.url}</span>}<span className="mt-1 block first-letter:uppercase">{active.error}</span></>}
            action={<Button variant="primary" onClick={() => id !== null && void api.reload(id)}>Try Again</Button>} />
        )}
      </div>
    </div>
  );
}
