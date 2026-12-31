import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from "react";
import { createPortal } from "react-dom";
import clsx from "clsx";
import { AlertCircle, ChevronLeft, ChevronRight, Inbox, Loader2, X } from "lucide-react";
import { toast } from "sonner";
import { ApiError } from "../lib/api";
import { humanize } from "../lib/format";

/*
 * Shared building blocks of the Premium Classic design system. Colours, shadows,
 * radii and motion come from the tokens in index.css; pages should use these
 * components instead of styling similar elements on their own.
 */

/* ------------------------------ errors ------------------------------ */

export function showError(err: unknown) {
  if (err instanceof ApiError) {
    if (err.code === "UNAUTHENTICATED") return; // handled by the auth provider
    toast.error(err.code === "BUSY" ? "The sheet is busy, try again in a moment." : err.message);
  } else {
    toast.error(err instanceof Error ? err.message : "Something went wrong.");
  }
}

/* ------------------------------ basics ------------------------------ */

type ButtonVariant = "primary" | "secondary" | "outline" | "ghost" | "danger" | "danger-outline" | "success";
type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: "sm" | "md";
  loading?: boolean;
  icon?: ReactNode;
};

/** Focus ring shared by every interactive control. */
export const focusRing = "focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60 focus-visible:ring-offset-1 focus-visible:ring-offset-white";

export function buttonClass(variant: ButtonVariant = "secondary", size: NonNullable<ButtonProps["size"]> = "md", className?: string, iconOnly = false) {
  return clsx(
    "inline-flex select-none items-center justify-center gap-2 whitespace-nowrap rounded-control font-medium",
    "transition-[background-color,border-color,color,box-shadow,transform] duration-150 ease-soft active:scale-[0.97]",
    "disabled:pointer-events-none disabled:opacity-55",
    focusRing,
    size === "sm" ? clsx("h-8 text-xs", iconOnly ? "w-8" : "px-3") : clsx("h-9 text-sm", iconOnly ? "w-9" : "px-3.5"),
    variant === "primary" && "bg-brand-600 text-white shadow-card hover:bg-brand-700 active:bg-brand-800",
    variant === "secondary" && "border border-ink-200 bg-white text-ink-700 shadow-card hover:border-ink-300 hover:bg-ink-50 hover:text-ink-900",
    variant === "outline" && "border border-brand-200 bg-transparent text-brand-600 hover:border-brand-300 hover:bg-brand-50",
    variant === "ghost" && "text-ink-600 hover:bg-ink-100 hover:text-ink-900",
    variant === "danger" && "bg-danger-600 text-white shadow-card hover:bg-danger-700",
    variant === "danger-outline" && "border border-danger-200 bg-white text-danger-600 shadow-card hover:border-danger-300 hover:bg-danger-50 hover:text-danger-700",
    variant === "success" && "bg-success-600 text-white shadow-card hover:bg-success-700",
    className,
  );
}

export function Button({ variant = "secondary", size = "md", loading, icon, className, children, disabled, ...rest }: ButtonProps) {
  const iconOnly = !children && Boolean(icon || loading);
  return (
    <button {...rest} disabled={disabled || loading} className={buttonClass(variant, size, className, iconOnly)}>
      {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : icon}
      {children}
    </button>
  );
}

/** An external link that looks like a button (opens in a new tab). */
export function ButtonLink({ href, variant = "secondary", size = "md", icon, className, children }: {
  href: string; variant?: ButtonVariant; size?: ButtonProps["size"]; icon?: ReactNode; className?: string; children: ReactNode;
}) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()} className={buttonClass(variant, size, className)}>
      {icon}
      {children}
    </a>
  );
}

/** Surface for a section: white, soft border, subtle shadow. */
export const cardClass = "rounded-card border border-ink-200 bg-white shadow-card";

export const darkCardClass = "card-dark relative overflow-hidden rounded-card border border-forest-700/60 bg-gradient-to-br from-forest-950 via-forest-900 to-forest-800 text-white shadow-card";

export function Card({ title, action, className, children, compact = false, dark = true }: { dark?: boolean; title?: ReactNode; action?: ReactNode; className?: string; children: ReactNode; /** smaller header and padding */ compact?: boolean }) {
  return (
    <section className={clsx(dark ? darkCardClass : cardClass, className)}>
      {(title || action) && (
        <header className={clsx("flex items-center justify-between gap-3 border-b border-ink-100 px-4", compact ? "min-h-8 py-1" : "min-h-12 py-2.5")}>
          <h2 className="text-[13px] font-semibold tracking-tight text-ink-800">{title}</h2>
          {action}
        </header>
      )}
      <div className={compact ? "p-2.5" : "p-4"}>{children}</div>
    </section>
  );
}

type Tone = "slate" | "green" | "amber" | "red" | "blue" | "indigo";

export function Badge({ tone = "slate", children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return (
    <span
      className={clsx(
        "inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium leading-4 ring-1 ring-inset",
        tone === "slate" && "bg-ink-100 text-ink-700 ring-ink-200",
        tone === "green" && "bg-success-50 text-success-700 ring-success-200",
        tone === "amber" && "bg-warning-50 text-warning-700 ring-warning-200",
        tone === "red" && "bg-danger-50 text-danger-700 ring-danger-200",
        tone === "blue" && "bg-info-50 text-info-700 ring-info-200",
        tone === "indigo" && "bg-brand-50 text-brand-600 ring-brand-200",
        className,
      )}
    >
      {children}
    </span>
  );
}

export function PriorityBadge({ value }: { value: string }) {
  if (!value) return <span className="text-ink-400">—</span>;
  const tone = value === "HIGH" ? "green" : value === "MEDIUM" ? "amber" : "slate";
  return <Badge tone={tone}>{humanize(value)}</Badge>;
}

export function ExecutionBadge({ value }: { value: string }) {
  if (value === "RUNNING") return <Badge tone="blue"><Loader2 className="h-3 w-3 animate-spin" />Running</Badge>;
  if (value === "SUCCESS") return <Badge tone="green">Success</Badge>;
  if (value === "PARTIAL") return <Badge tone="amber">Partial</Badge>;
  if (value === "FAILED") return <Badge tone="red">Failed</Badge>;
  return <Badge>{humanize(value)}</Badge>;
}

export function StatusBadge({ value }: { value: string }) {
  const tone =
    value === "CONVERTED" || value === "INTERESTED" || value === "CONFIRMED_NO_WEBSITE" ? "green"
    : value === "NEW" || value === "PENDING" ? "indigo"
    : value === "FOLLOW_UP" || value === "CONTACTED" ? "blue"
    : value === "NOT_INTERESTED" || value === "INVALID" || value === "DISCARDED" ? "red"
    : "slate";
  return <Badge tone={tone}>{humanize(value)}</Badge>;
}

/* ------------------------------ form controls ------------------------------ */

/** Text inputs, selects and text areas share this look. */
export const fieldClass = clsx(
  "w-full rounded-control border border-ink-200 bg-white px-3 text-sm text-ink-800 shadow-[inset_0_1px_1px_rgb(31_29_26/0.03)]",
  "placeholder:text-ink-400 transition-[border-color,box-shadow] duration-150",
  "hover:border-ink-300 focus:border-brand-500 focus:outline-none focus:ring-3 focus:ring-brand-500/15",
  "disabled:cursor-not-allowed disabled:bg-ink-50 disabled:text-ink-500",
  "aria-[invalid=true]:border-danger-400 aria-[invalid=true]:focus:ring-danger-500/15",
);

export function Input({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...rest} className={clsx(fieldClass, "h-9", className)} />;
}

export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select {...rest} className={clsx(fieldClass, "select-chevron h-9 cursor-pointer appearance-none pr-9", className)}>
      {children}
    </select>
  );
}

export function Field({ label, hint, error, hideLabel, children }: {
  label: string; hint?: ReactNode; error?: string;
  /** The label is still read by screen readers (use when a heading already names the field). */
  hideLabel?: boolean;
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className={hideLabel ? "sr-only" : "block text-[13px] font-medium text-ink-700"}>{label}</label>
      {children(id)}
      {error
        ? <p className="anim-fade flex items-start gap-1 text-xs text-danger-600"><AlertCircle className="mt-px h-3.5 w-3.5 shrink-0" />{error}</p>
        : hint ? <p className="text-xs leading-relaxed text-ink-500">{hint}</p> : null}
    </div>
  );
}

export function Switch({ checked, onChange, disabled, label }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={(e) => { e.stopPropagation(); onChange(!checked); }}
      className={clsx(
        "relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors duration-200 ease-soft disabled:cursor-not-allowed disabled:opacity-55",
        focusRing,
        checked ? "bg-brand-600" : "bg-ink-300",
      )}
    >
      <span className={clsx("inline-block h-5 w-5 rounded-full bg-white shadow-card transition-transform duration-200 ease-soft", checked ? "translate-x-5" : "translate-x-0.5")} />
    </button>
  );
}

/* ------------------------------ overlays ------------------------------ */

// Open dialogs and drawers, newest last: Escape closes only the top one
// (e.g. a lead panel opened from an Overview popup).
const escapeStack: (() => void)[] = [];
// The handled key is marked (defaultPrevented) so other Escape listeners, e.g. a popover under the dialog, leave it alone.
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && escapeStack.length) { e.preventDefault(); escapeStack[escapeStack.length - 1](); }
});

function useEscape(open: boolean, onClose: () => void) {
  // Keep the latest onClose without re-registering, so the stack order stays the opening order.
  const latest = useRef(onClose);
  useEffect(() => { latest.current = onClose; });
  useEffect(() => {
    if (!open) return;
    const close = () => latest.current();
    escapeStack.push(close);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      const i = escapeStack.indexOf(close);
      if (i !== -1) escapeStack.splice(i, 1);
      document.body.style.overflow = overflow;
    };
  }, [open]);
}

const EXIT_MS = 150;

/**
 * Keeps an overlay on screen for its closing animation. While closing it shows
 * what it showed last (the page may already have cleared the data).
 */
function usePresence<T>(open: boolean, content: T) {
  const [closing, setClosing] = useState(false);
  const wasOpen = useRef(open);
  const last = useRef(content);
  if (open) last.current = content;
  useEffect(() => {
    if (open) { wasOpen.current = true; setClosing(false); return; }
    if (!wasOpen.current) return;
    wasOpen.current = false;
    setClosing(true);
    const t = setTimeout(() => setClosing(false), EXIT_MS);
    return () => clearTimeout(t);
  }, [open]);
  // wasOpen is still true in the very render that follows a close, so the exit animation starts at once
  // (without it the popup vanished for one frame, then reappeared and slid out: a visible flicker).
  const leaving = !open && (closing || wasOpen.current);
  return { visible: open || leaving, closing: leaving, content: open ? content : last.current };
}

const closeButton = clsx("rounded-control p-1.5 text-ink-400 transition-colors hover:bg-ink-100 hover:text-ink-700", focusRing);

export function Dialog({ open, onClose, title, description, children, footer, size = "md", side = false, fit = false, flush = false, premium = false }: {
  open: boolean; onClose: () => void; title: string; description?: ReactNode; children: ReactNode; footer?: ReactNode;
  /** A subtle blur of the page behind the popup (the popup itself stays sharp). */
  blurBackdrop?: boolean;
  /** Docked to the right edge of the window, full height, instead of centred. */
  side?: boolean;
  /** With side: only as tall as the content (up to the window) instead of full height. */
  fit?: boolean;
  /** No padding and no scrolling in the body: the content fills it (a chat window). */
  flush?: boolean;
  /** Dark green and gold shell instead of the light one. */
  premium?: boolean;
  /** xl: a wide popup for lists (full screen on phones). */
  size?: "sm" | "md" | "lg" | "xl";
}) {
  useEscape(open, onClose);
  const p = usePresence(open, { title, description, children, footer });
  if (!p.visible) return null;
  const { content: c, closing } = p;
  const xl = size === "xl";
  return createPortal(
    <div className={clsx("fixed inset-0 z-50 flex", side ? "justify-end p-2 sm:p-3" : clsx("items-center justify-center", xl ? "sm:p-4" : "p-4"), closing && "pointer-events-none")} aria-hidden={closing || undefined}>
      <div className={clsx("absolute inset-0 bg-ink-900/55", closing ? "anim-fade-out" : "anim-fade")} onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={c.title}
        className={clsx(
          "relative flex w-full flex-col overflow-hidden border shadow-pop",
          premium ? "border-gold-400/40 bg-gradient-to-b from-forest-900 to-forest-950 text-white" : "border-ink-200 bg-white",
          side ? (closing ? "anim-slide-right-out" : "anim-slide-right") : closing ? "anim-pop-out" : "anim-pop",
          side ? clsx("rounded-card", fit ? "h-fit max-h-full self-start" : "h-full") : xl ? "h-full max-w-6xl sm:h-[90vh] sm:rounded-card" : "max-h-[90vh] rounded-card",
          size === "sm" ? "max-w-sm" : size === "lg" ? "max-w-2xl" : size === "md" ? "max-w-lg" : "",
        )}
      >
        <header className={clsx("flex items-start justify-between gap-3 border-b px-5 py-3.5", premium ? "border-gold-400/25" : "border-ink-100")}>
          <div className="min-w-0">
            <h2 className={clsx("text-base font-semibold tracking-tight", premium ? "text-gold-200" : "text-ink-900")}>{c.title}</h2>
            {c.description && <div className="mt-0.5 text-[13px] text-ink-500">{c.description}</div>}
          </div>
          <button onClick={onClose} className={clsx(closeButton, premium && "!text-white/70 hover:!bg-white/10 hover:!text-white")} aria-label="Close">
            <X className="h-4.5 w-4.5" />
          </button>
        </header>
        <div className={clsx(flush ? "min-h-0 flex-1 overflow-hidden" : "overflow-y-auto overscroll-contain px-5 py-4", (xl || (side && !fit)) && "flex-1", xl && "bg-ink-50")}>{c.children}</div>
        {c.footer && <footer className={clsx("flex flex-wrap justify-end gap-2 border-t px-5 py-3", premium ? "border-gold-400/25 bg-black/20" : "border-ink-100 bg-ink-50/60")}>{c.footer}</footer>}
      </div>
    </div>,
    document.body,
  );
}

export function Drawer({ open, onClose, title, children, side = "right", width = "max-w-lg" }: {
  open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; side?: "left" | "right"; width?: string;
}) {
  useEscape(open, onClose);
  const p = usePresence(open, { title, children });
  if (!p.visible) return null;
  const { content: c, closing } = p;
  const slide = side === "right"
    ? (closing ? "anim-slide-right-out" : "anim-slide-right")
    : (closing ? "anim-slide-left-out" : "anim-slide-left");
  return createPortal(
    <div className={clsx("fixed inset-0 z-50", closing && "pointer-events-none")} aria-hidden={closing || undefined}>
      <div className={clsx("absolute inset-0 bg-ink-900/55", closing ? "anim-fade-out" : "anim-fade")} onClick={onClose} />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={typeof c.title === "string" ? c.title : undefined}
        className={clsx("absolute top-0 flex h-full w-full flex-col bg-white shadow-pop", slide, width, side === "right" ? "right-0 border-l border-ink-200" : "left-0 border-r border-ink-200")}
      >
        <header className="flex items-center justify-between gap-3 border-b border-ink-100 px-5 py-3.5">
          <div className="min-w-0 text-base font-semibold tracking-tight text-ink-900">{c.title}</div>
          <button onClick={onClose} className={closeButton} aria-label="Close">
            <X className="h-4.5 w-4.5" />
          </button>
        </header>
        <div className="flex-1 overflow-y-auto overscroll-contain">{c.children}</div>
      </aside>
    </div>,
    document.body,
  );
}

export function ConfirmDialog({ open, onClose, onConfirm, title, message, confirmLabel = "Confirm", loading, danger }: {
  open: boolean; onClose: () => void; onConfirm: () => void; title: string; message: ReactNode;
  confirmLabel?: string; loading?: boolean; danger?: boolean;
}) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      size="sm"
      footer={<>
        <Button onClick={onClose} disabled={loading}>Cancel</Button>
        <Button variant={danger ? "danger" : "primary"} onClick={onConfirm} loading={loading}>{confirmLabel}</Button>
      </>}
    >
      <div className="text-sm leading-relaxed text-ink-600">{message}</div>
    </Dialog>
  );
}

/* ------------------------------ states ------------------------------ */

export function Skeleton({ className }: { className?: string }) {
  return <div className={clsx("skeleton rounded-control", className)} />;
}

export function TableSkeleton({ rows = 8 }: { rows?: number }) {
  return (
    <div className="space-y-2.5 p-4">
      {Array.from({ length: rows }, (_, i) => <Skeleton key={i} className="h-8 w-full" />)}
    </div>
  );
}

export function EmptyState({ title, message, action, icon }: { title: string; message?: ReactNode; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="anim-fade flex flex-col items-center justify-center px-6 py-12 text-center">
      <div className="mb-3 rounded-full bg-ink-100 p-2.5 text-ink-400 ring-1 ring-ink-200">{icon ?? <Inbox className="h-5 w-5" />}</div>
      <h3 className="text-sm font-semibold text-ink-800">{title}</h3>
      {message && <p className="mt-1 max-w-sm text-[13px] leading-relaxed text-ink-500">{message}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const message = error instanceof Error ? error.message : "Something went wrong.";
  return (
    <EmptyState
      title="Could Not Load Data"
      message={message}
      icon={<AlertCircle className="h-5 w-5 text-danger-500" />}
      action={onRetry && <Button onClick={onRetry}>Try Again</Button>}
    />
  );
}

export function Pagination({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);
  return (
    <div className="flex items-center justify-between gap-3 border-t border-ink-100 px-4 py-2.5 text-[13px] text-ink-600">
      <span className="tabular">Showing {from}–{to} of {total}</span>
      <div className="flex items-center gap-2">
        <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => onPage(page - 1)} icon={<ChevronLeft className="h-4 w-4" />} aria-label="Previous page" />
        <span className="tabular text-xs">Page {page} of {pages}</span>
        <Button size="sm" variant="secondary" disabled={page >= pages} onClick={() => onPage(page + 1)} icon={<ChevronRight className="h-4 w-4" />} aria-label="Next page" />
      </div>
    </div>
  );
}

export function PageHeader({ title, description, actions, dark = true, compact = false }: { compact?: boolean; title: ReactNode; description?: ReactNode; actions?: ReactNode; /** administrator pages: a dark forest banner */ dark?: boolean }) {
  return (
    <div className={clsx(compact ? "mb-2" : "mb-5", "flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between", dark && "page-banner", dark && "relative overflow-hidden rounded-card border border-forest-700/60 bg-gradient-to-br from-forest-950 via-forest-900 to-forest-800 px-5 py-4 shadow-card")}>
      {dark && <span aria-hidden className="pointer-events-none absolute -right-12 -top-14 h-44 w-44 rounded-full bg-gold-400/10 blur-2xl" />}
      <div className="relative min-w-0">
        <h1 className={clsx("font-semibold tracking-tight ", compact ? "text-xl leading-6" : "text-[22px] leading-7", "", dark ? "text-white" : "text-[#fbf7ec] [text-shadow:0_1px_3px_rgba(4,25,29,0.4)]")}>{title}</h1>
        {description && <p className={clsx("mt-1 text-sm", dark ? "text-white/72" : "font-medium text-[#f4efe0] [text-shadow:0_1px_3px_rgba(4,25,29,0.45)]")}>{description}</p>}
      </div>
      {actions && <div className="relative flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** A small external link that only renders safe http(s) URLs. */
export function ExtLink({ href, children, className }: { href?: string; children: ReactNode; className?: string }) {
  if (!href) return <>{children}</>;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={clsx("text-brand-600 underline-offset-2 hover:text-brand-500 hover:underline", className)}>
      {children}
    </a>
  );
}
