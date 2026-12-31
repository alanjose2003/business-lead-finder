import type { QueryClient } from "@tanstack/react-query";

/**
 * Remembers the dashboards' last answers for this browser tab, so a reload or a return to the page shows
 * the last numbers at once while fresh ones load in the background. Kept in sessionStorage only (gone when
 * the tab closes or the person signs out) and tied to the signed-in email.
 */
const KEY = "blf.qc";
const KEYS = new Set(["overview", "daily-leads", "team-feed", "admin-follow-alerts", "follow-ups", "configs"]);
/** The parent dashboard: its company list and figures, not the log pages. */
const kept = (key: readonly unknown[]) => KEYS.has(String(key[0])) || (key[0] === "parent" && (key[1] === "overview" || key[1] === "panel"));
const MAX_BYTES = 400_000;

const company = () => { try { return sessionStorage.getItem("blf_company") || ""; } catch { return ""; } };
type Saved = { company?: string; email: string; at: number; items: { key: unknown[]; data: unknown; at: number }[] };

function tokenEmail(): string {
  try {
    const t = sessionStorage.getItem("blf_id_token");
    if (!t) return "";
    const p = JSON.parse(atob(t.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    return String(p.email || "").toLowerCase();
  } catch { return ""; }
}

export function clearQueryCache() { try { sessionStorage.removeItem(KEY); } catch { /* ignore */ } }

let restored = false;
/** True when the last answers of the Overview were put back at start-up. */
export const hasRestoredOverview = () => restored;

export function restoreQueryCache(qc: QueryClient) {
  try {
    const raw = sessionStorage.getItem(KEY);
    const email = tokenEmail();
    if (!raw || !email) return;
    const s = JSON.parse(raw) as Saved;
    if (s.email !== email || (s.company || "") !== company() || Date.now() - s.at > 6 * 3600_000) return;
    for (const it of s.items) {
      qc.setQueryData(it.key, it.data, { updatedAt: it.at });
      if (it.key[0] === "overview") restored = true;
    }
  } catch { /* a damaged snapshot is just ignored */ }
}

export function persistQueryCache(qc: QueryClient) {
  let timer = 0;
  const save = () => {
    timer = 0;
    try {
      const email = tokenEmail();
      if (!email) return;
      const items = qc.getQueryCache().getAll()
        .filter((q) => kept(q.queryKey) && q.state.status === "success" && q.state.data !== undefined)
        .map((q) => ({ key: q.queryKey as unknown[], data: q.state.data, at: q.state.dataUpdatedAt }));
      const text = JSON.stringify({ email, company: company(), at: Date.now(), items } satisfies Saved);
      if (text.length < MAX_BYTES) sessionStorage.setItem(KEY, text);
    } catch { /* storage full or blocked: just not remembered */ }
  };
  qc.getQueryCache().subscribe((e) => {
    if (e.type === "updated" && e.action.type === "success" && !timer) timer = window.setTimeout(save, 1500);
  });
}
