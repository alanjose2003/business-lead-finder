import { useEffect, useId, useRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from "react";
import { createPortal } from "react-dom";
import clsx from "clsx";
import { ChevronLeft, ChevronRight, Inbox, Loader2, X } from "lucide-react";
import { toast } from "sonner";
import { ApiError } from "../lib/api";
import { humanize } from "../lib/format";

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

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "danger" | "success";
  size?: "sm" | "md";
  loading?: boolean;
  icon?: ReactNode;
};

export function buttonClass(variant: NonNullable<ButtonProps["variant"]> = "secondary", size: NonNullable<ButtonProps["size"]> = "md", className?: string) {
  return clsx(
    "inline-flex items-center justify-center gap-2 rounded-lg font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-60 whitespace-nowrap",
    size === "sm" ? "h-8 px-3 text-xs" : "h-10 px-4 text-sm",
    variant === "primary" && "bg-indigo-600 text-white hover:bg-indigo-700",
    variant === "secondary" && "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50",
    variant === "ghost" && "text-slate-600 hover:bg-slate-100",
    variant === "danger" && "bg-red-600 text-white hover:bg-red-700",
    variant === "success" && "bg-emerald-600 text-white hover:bg-emerald-700",
    className,
  );
}

export function Button({ variant = "secondary", size = "md", loading, icon, className, children, disabled, ...rest }: ButtonProps) {
  return (
    <button {...rest} disabled={disabled || loading} className={buttonClass(variant, size, className)}>
      {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : icon}
      {children}
    </button>
  );
}

/** An external link that looks like a button (opens in a new tab). */
export function ButtonLink({ href, variant = "secondary", size = "md", icon, className, children }: {
  href: string; variant?: ButtonProps["variant"]; size?: ButtonProps["size"]; icon?: ReactNode; className?: string; children: ReactNode;
}) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()} className={buttonClass(variant, size, className)}>
      {icon}
      {children}
    </a>
  );
}

export function Card({ title, action, className, children }: { title?: ReactNode; action?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <section className={clsx("rounded-xl border border-slate-200 bg-white shadow-sm", className)}>
      {(title || action) && (
        <header className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-3">
          <h2 className="text-sm font-semibold text-slate-800">{title}</h2>
          {action}
        </header>
      )}
      <div className="p-5">{children}</div>
    </section>
  );
}

export function Badge({ tone = "slate", children, className }: { tone?: "slate" | "green" | "amber" | "red" | "blue" | "indigo"; children: ReactNode; className?: string }) {
  return (
    <span
      className={clsx(
        "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap",
        tone === "slate" && "bg-slate-100 text-slate-700",
        tone === "green" && "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200",
        tone === "amber" && "bg-amber-50 text-amber-700 ring-1 ring-amber-200",
        tone === "red" && "bg-red-50 text-red-700 ring-1 ring-red-200",
        tone === "blue" && "bg-sky-50 text-sky-700 ring-1 ring-sky-200",
        tone === "indigo" && "bg-indigo-50 text-indigo-700 ring-1 ring-indigo-200",
        className,
      )}
    >
      {children}
    </span>
  );
}

export function PriorityBadge({ value }: { value: string }) {
  if (!value) return <span className="text-slate-400">—</span>;
  const tone = value === "HIGH" ? "green" : value === "MEDIUM" ? "amber" : "slate";
  return <Badge tone={tone}>{value}</Badge>;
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

const fieldClass =
  "h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-800 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 disabled:bg-slate-50";

export function Input({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...rest} className={clsx(fieldClass, className)} />;
}

export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select {...rest} className={clsx(fieldClass, "pr-8", className)}>
      {children}
    </select>
  );
}

export function Field({ label, hint, error, children }: { label: string; hint?: ReactNode; error?: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-medium text-slate-700">{label}</label>
      {children(id)}
      {error ? <p className="text-xs text-red-600">{error}</p> : hint ? <p className="text-xs text-slate-500">{hint}</p> : null}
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
        "relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:cursor-not-allowed disabled:opacity-60",
        checked ? "bg-indigo-600" : "bg-slate-300",
      )}
    >
      <span className={clsx("inline-block h-5 w-5 rounded-full bg-white shadow transition-transform", checked ? "translate-x-5" : "translate-x-0.5")} />
    </button>
  );
}

/* ------------------------------ overlays ------------------------------ */

// Open dialogs and drawers, newest last: Escape closes only the top one
// (e.g. a lead panel opened from an Overview popup).
const escapeStack: (() => void)[] = [];
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && escapeStack.length) escapeStack[escapeStack.length - 1]();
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

export function Dialog({ open, onClose, title, description, children, footer, size = "md" }: {
  open: boolean; onClose: () => void; title: string; description?: ReactNode; children: ReactNode; footer?: ReactNode;
  /** xl: a wide popup for lists (full screen on phones). */
  size?: "sm" | "md" | "lg" | "xl";
}) {
  useEscape(open, onClose);
  if (!open) return null;
  const xl = size === "xl";
  return createPortal(
    <div className={clsx("fixed inset-0 z-50 flex items-center justify-center", xl ? "sm:p-4" : "p-4")}>
      <div className="anim-fade absolute inset-0 bg-slate-900/40" onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={clsx(
          "anim-pop relative flex w-full flex-col bg-white shadow-xl",
          xl ? "h-full max-w-6xl sm:h-[90vh] sm:rounded-xl" : "max-h-[90vh] rounded-xl",
          size === "sm" ? "max-w-sm" : size === "lg" ? "max-w-2xl" : size === "md" ? "max-w-lg" : "",
        )}
      >
        <header className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-slate-900">{title}</h2>
            {description && <div className="mt-0.5 text-sm text-slate-500">{description}</div>}
          </div>
          <button onClick={onClose} className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600" aria-label="Close">
            <X className="h-5 w-5" />
          </button>
        </header>
        <div className={clsx("overflow-y-auto px-5 py-4", xl && "flex-1 bg-slate-50")}>{children}</div>
        {footer && <footer className="flex justify-end gap-2 border-t border-slate-100 px-5 py-3">{footer}</footer>}
      </div>
    </div>,
    document.body,
  );
}

export function Drawer({ open, onClose, title, children, side = "right", width = "max-w-lg" }: {
  open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; side?: "left" | "right"; width?: string;
}) {
  useEscape(open, onClose);
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-50">
      <div className="absolute inset-0 bg-slate-900/40" onClick={onClose} />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === "string" ? title : undefined}
        className={clsx("absolute top-0 flex h-full w-full flex-col bg-white shadow-xl", width, side === "right" ? "right-0" : "left-0")}
      >
        <header className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div className="min-w-0 text-base font-semibold text-slate-900">{title}</div>
          <button onClick={onClose} className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600" aria-label="Close">
            <X className="h-5 w-5" />
          </button>
        </header>
        <div className="flex-1 overflow-y-auto">{children}</div>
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
      <div className="text-sm text-slate-600">{message}</div>
    </Dialog>
  );
}

/* ------------------------------ states ------------------------------ */

export function Skeleton({ className }: { className?: string }) {
  return <div className={clsx("animate-pulse rounded-md bg-slate-200/70", className)} />;
}

export function TableSkeleton({ rows = 8 }: { rows?: number }) {
  return (
    <div className="space-y-3 p-5">
      {Array.from({ length: rows }, (_, i) => <Skeleton key={i} className="h-9 w-full" />)}
    </div>
  );
}

export function EmptyState({ title, message, action, icon }: { title: string; message?: ReactNode; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
      <div className="mb-3 rounded-full bg-slate-100 p-3 text-slate-400">{icon ?? <Inbox className="h-6 w-6" />}</div>
      <h3 className="text-sm font-semibold text-slate-800">{title}</h3>
      {message && <p className="mt-1 max-w-sm text-sm text-slate-500">{message}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const message = error instanceof Error ? error.message : "Something went wrong.";
  return (
    <EmptyState
      title="Could not load data"
      message={message}
      action={onRetry && <Button onClick={onRetry}>Try again</Button>}
    />
  );
}

export function Pagination({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);
  return (
    <div className="flex items-center justify-between gap-3 border-t border-slate-100 px-4 py-3 text-sm text-slate-600">
      <span>Showing {from}–{to} of {total}</span>
      <div className="flex items-center gap-2">
        <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => onPage(page - 1)} icon={<ChevronLeft className="h-4 w-4" />} aria-label="Previous page" />
        <span className="text-xs">Page {page} of {pages}</span>
        <Button size="sm" variant="secondary" disabled={page >= pages} onClick={() => onPage(page + 1)} icon={<ChevronRight className="h-4 w-4" />} aria-label="Next page" />
      </div>
    </div>
  );
}

export function PageHeader({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">{title}</h1>
        {description && <p className="mt-1 text-sm text-slate-500">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

/** A small external link that only renders safe http(s) URLs. */
export function ExtLink({ href, children, className }: { href?: string; children: ReactNode; className?: string }) {
  if (!href) return <>{children}</>;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={clsx("text-indigo-600 hover:underline", className)}>
      {children}
    </a>
  );
}
