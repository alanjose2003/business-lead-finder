import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent } from "react";
import clsx from "clsx";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Bookmark, Check, ChevronDown, Loader2, Pencil, Trash2, X } from "lucide-react";
import { api, ApiError } from "../lib/api";
import type { OverviewFilters, SavedFilter, SavedFilterValue } from "../lib/types";
import { ConfirmDialog, showError } from "./ui";

export const SAVED_FILTERS_KEY = ["savedFilters"];
export const NAME_MAX = 60;
const FIELDS: (keyof OverviewFilters)[] = ["main_category", "subcategory", "city", "status", "priority", "website", "group", "discovered_by"];
const CLOSE_MS = 140;

// The search part of a saved filter is compared without its config_id (the link to a saved search changes after a run).
// Keys are sorted, so the stored copy (made by the server) and the form compare equal.
const discoveryKey = (f: SavedFilterValue) => {
  if (!f.discovery) return "";
  const d: Record<string, unknown> = { place_id: "", ...f.discovery, config_id: "" };
  return JSON.stringify(Object.keys(d).sort().map(k => [k, d[k]]));
};
export const sameFilters = (a: SavedFilterValue, b: SavedFilterValue) =>
  FIELDS.every(k => (a[k] || "") === (b[k] || "")) && discoveryKey(a) === discoveryKey(b);
export const noFilters = (f: SavedFilterValue) => FIELDS.every(k => !f[k]) && !f.discovery;
export const cleanName = (n: string) => n.replace(/\s+/g, " ").trim();

/** The user's saved filters (one shared cache entry, so the list is fetched once). */
export function useSavedFilters(enabled: boolean) {
  return useQuery({
    queryKey: SAVED_FILTERS_KEY, queryFn: () => api<SavedFilter[]>("listSavedFilters"),
    enabled, staleTime: 5 * 60_000,
  });
}

// Styled for the Overview Filter panel.
const focusRing = "focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/50";
const iconBtn = clsx(
  "flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-ink-400 transition-colors duration-150",
  focusRing,
);

/**
 * Saved filters dropdown at the top of the Overview Filter panel. Lists only the
 * names: pick one to load it into the fields below, pencil to rename (or update it
 * to the selected fields), bin to delete. Stored per user on the server.
 */
export function SavedFiltersDropdown({ current, onPick, startOpen = false }: { current: SavedFilterValue; onPick: (f: SavedFilterValue, saved: SavedFilter) => void; startOpen?: boolean }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(startOpen);   // startOpen: the list is already showing when the popup appears
  const [closing, setClosing] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  const list = useSavedFilters(true);
  const filters = list.data ?? [];
  const selected = noFilters(current) ? undefined : filters.find(f => sameFilters(f.filter, current));

  const [editing, setEditing] = useState<{ id: string; name: string; update: boolean } | null>(null);
  const [error, setError] = useState("");
  const [deleting, setDeleting] = useState<SavedFilter | null>(null);

  const close = () => {
    if (!open || closing) return;
    setClosing(true);
    window.setTimeout(() => { setOpen(false); setClosing(false); setEditing(null); setError(""); }, CLOSE_MS);
  };

  useEffect(() => {
    if (!open) return;
    // An open pop-up (not one already fading out) handles Escape itself.
    // A pop-up the list sits inside (the Filter popup) does not count: only one opened on top of it.
    const above = (d: Element) => !d.contains(ref.current);
    const inModal = () => [...document.querySelectorAll('[aria-modal="true"]')].some(d => above(d) && !d.closest('[aria-hidden="true"]'));
    const onDown = (e: MouseEvent) => {
      const m = (e.target as Element).closest?.('[aria-modal="true"]');
      if (!ref.current?.contains(e.target as Node) && !(m && above(m))) close();
    };
    // Capture phase: Escape closes only this list, not the Filter panel around it.
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !inModal()) { e.preventDefault(); e.stopPropagation(); close(); } };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey, true);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey, true); };
  });

  const done = (r: { filters: SavedFilter[] }) => { qc.setQueryData(SAVED_FILTERS_KEY, r.filters); setError(""); };

  const save = useMutation({
    mutationFn: (p: { name: string; filter_id: string; filter?: OverviewFilters }) =>
      api<{ saved: SavedFilter; filters: SavedFilter[] }>("saveSavedFilter", p),
    onSuccess: (r) => { done(r); setEditing(null); toast.success(`Saved filter "${r.saved.name}" updated`); },
    onError: (err) => {
      if (err instanceof ApiError && (err.code === "DUPLICATE" || err.code === "INVALID_INPUT")) setError(err.message);
      else showError(err);
    },
  });

  const remove = useMutation({
    mutationFn: (f: SavedFilter) => api<{ filters: SavedFilter[] }>("deleteSavedFilter", { filter_id: f.filter_id }),
    onSuccess: (r, f) => { done(r); setDeleting(null); toast.success(`Filter "${f.name}" deleted`); },
    onError: showError,
  });

  const pick = (f: SavedFilter) => { onPick({ ...f.filter }, f); close(); };

  const submitEdit = (e: FormEvent) => {
    e.preventDefault();
    if (!editing || save.isPending) return;
    const name = cleanName(editing.name);
    if (!name) { setError("Enter a name."); return; }
    if (name.length > NAME_MAX) { setError(`Use at most ${NAME_MAX} characters.`); return; }
    save.mutate({ filter_id: editing.id, name, ...(editing.update ? { filter: current } : {}) });
  };
  // Escape in the name box cancels just that box.
  const escCancels = (e: ReactKeyboardEvent) => {
    if (e.key === "Escape") { e.stopPropagation(); e.nativeEvent.stopImmediatePropagation(); setEditing(null); setError(""); }
  };

  const notDeployed = list.error instanceof ApiError && list.error.code === "UNKNOWN_ACTION";
  const nameInput = "h-8 min-w-0 flex-1 rounded-full border border-ink-200 bg-white px-3 text-[13px] text-ink-900 outline-none transition focus:border-brand-400 focus:ring-2 focus:ring-brand-500/25";

  return (
    <div className="relative" ref={ref}>
      <button
        type="button" onClick={() => (open ? close() : setOpen(true))}
        aria-expanded={open && !closing} aria-haspopup="listbox" aria-label="Saved filters"
        className={clsx(
          "flex h-10 w-full cursor-pointer items-center gap-2 rounded-full border-2 bg-white px-4 text-left text-sm font-semibold transition-colors duration-150",
          open && !closing ? "border-brand-500" : "border-brand-400 hover:border-brand-500", focusRing,
        )}
      >
        <Bookmark className={clsx("h-4 w-4 shrink-0", selected ? "fill-gold-400 text-gold-600" : "text-ink-400")} />
        <span className={clsx("min-w-0 flex-1 truncate", selected ? "text-ink-800" : "text-ink-400")}>{selected?.name ?? "Saved filters"}</span>
        <ChevronDown className={clsx("h-4 w-4 shrink-0 text-ink-500 transition-transform duration-150", open && !closing && "rotate-180")} />
      </button>

      {open && (
        <div
          role="dialog" aria-label="Saved filters list"
          className={clsx(
            "absolute inset-x-0 top-full z-50 mt-1.5 overflow-hidden rounded-2xl border border-ink-200 bg-white p-1.5 text-ink-900 shadow-pop",
            closing ? "anim-pop-out" : "anim-pop",
          )}
        >
          {list.isLoading ? (
            <div className="flex items-center justify-center py-4 text-ink-400"><Loader2 className="h-4 w-4 animate-spin" /></div>
          ) : notDeployed ? (
            <p className="px-2.5 py-2 text-xs text-warning-700">Saved filters need the latest Apps Script deployment.</p>
          ) : list.isError ? (
            <p className="px-2.5 py-2 text-xs text-danger-600">Could not load. <button type="button" className="underline" onClick={() => list.refetch()}>Retry</button></p>
          ) : filters.length === 0 ? (
            <p className="px-2.5 py-2 text-xs text-ink-400">No saved filters</p>
          ) : (
            <ul className="max-h-60 space-y-0.5 overflow-y-auto" aria-label="Saved filters">
              {filters.map(f => {
                const active = selected?.filter_id === f.filter_id;
                if (editing?.id === f.filter_id) {
                  const differs = !noFilters(current) && !sameFilters(f.filter, current);
                  return (
                    <li key={f.filter_id} className="anim-fade rounded-xl bg-ink-50 p-1.5">
                      <form onSubmit={submitEdit} onKeyDown={escCancels} className="flex items-center gap-1" noValidate>
                        <input
                          autoFocus aria-label="Filter name" value={editing.name} maxLength={NAME_MAX + 10} className={nameInput}
                          onChange={e => { setEditing({ ...editing, name: e.target.value }); setError(""); }}
                        />
                        <button type="submit" title="Save" aria-label="Save" aria-busy={save.isPending} className={clsx(iconBtn, "text-brand-600 hover:bg-brand-50")}>
                          {save.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-4 w-4" />}
                        </button>
                        <button type="button" title="Cancel" aria-label="Cancel" onClick={() => { setEditing(null); setError(""); }} className={clsx(iconBtn, "hover:bg-ink-100 hover:text-ink-700")}>
                          <X className="h-4 w-4" />
                        </button>
                      </form>
                      {differs && (
                        <label className="mt-1.5 flex cursor-pointer items-center gap-2 px-1 text-[12px] text-ink-600">
                          <input type="checkbox" className="h-3.5 w-3.5 accent-[var(--color-brand-600)]" checked={editing.update} onChange={e => setEditing({ ...editing, update: e.target.checked })} />
                          Update to the filters selected below
                        </label>
                      )}
                      {error && <p className="anim-fade mt-1 px-1 text-[11px] text-danger-600">{error}</p>}
                    </li>
                  );
                }
                return (
                  <li key={f.filter_id} className={clsx("group flex items-center gap-0.5 rounded-xl pr-0.5 transition-colors duration-150", active ? "bg-brand-50" : "hover:bg-ink-50")}>
                    <button
                      type="button" onClick={() => pick(f)} title={`Use "${f.name}"`}
                      className={clsx("flex h-9 min-w-0 flex-1 items-center gap-2 rounded-xl px-2.5 text-left text-[13px]", focusRing, active ? "font-semibold text-brand-800" : "font-medium text-ink-800")}
                    >
                      <span className={clsx("h-1.5 w-1.5 shrink-0 rounded-full transition-colors", active ? "bg-gold-500" : "bg-ink-200 group-hover:bg-brand-400")} />
                      <span className="truncate">{f.name}</span>
                    </button>
                    <button type="button" title="Edit" aria-label={`Edit saved filter ${f.name}`}
                      onClick={() => { setError(""); setEditing({ id: f.filter_id, name: f.name, update: false }); }}
                      className={clsx(iconBtn, "hover:bg-brand-50 hover:text-brand-600")}>
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button type="button" title="Delete" aria-label={`Delete saved filter ${f.name}`} onClick={() => setDeleting(f)}
                      className={clsx(iconBtn, "hover:bg-danger-50 hover:text-danger-600")}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      <ConfirmDialog
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        onConfirm={() => deleting && remove.mutate(deleting)}
        loading={remove.isPending}
        danger
        title="Delete saved filter?"
        message={<>Delete <b>{deleting?.name}</b>? Only this saved filter is removed; your leads and searches are not affected.</>}
        confirmLabel="Delete"
      />
    </div>
  );
}
