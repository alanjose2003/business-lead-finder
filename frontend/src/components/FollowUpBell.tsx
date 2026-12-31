import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import clsx from "clsx";
import { AlertTriangle, Bell, CheckCircle2, ChevronRight, Clock } from "lucide-react";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { openSupport, useSupport } from "../lib/support";
import { formatDay } from "../lib/format";
import type { FollowUpItem, FollowUpList } from "../lib/types";
import type { AdminFollowAlerts } from "../lib/team";
import { Button, focusRing, showError } from "./ui";
import { prefetchLead } from "../lib/queries";

type Tab = "all" | "missed" | "today" | "done";
const TABS: { id: Tab; label: string }[] = [{ id: "all", label: "All" }, { id: "missed", label: "Missed" }, { id: "today", label: "Today" }, { id: "done", label: "Done" }];
const entryKey = (i: FollowUpItem, done: boolean) => `${i.business_id}|${i.follow_up_date}|${done ? "done" : "due"}`;

/**
 * Due follow-ups for the signed-in user's alerts (follow-up date today or
 * earlier, alert on, not marked done). The list comes from the sheet, so it is
 * the same on every device and after a refresh; emails are sent by the
 * server's hourly job, not by this component.
 */
export default function FollowUpBell() {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<Tab>("all");
  const ref = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { can, isAdmin } = useAuth();
  const support = useSupport();
  const complaints = support.data?.desk ? support.data.threads.filter((t) => t.unread > 0) : [];

  const q = useQuery({
    queryKey: ["follow-ups"],
    queryFn: () => api<FollowUpList>("listFollowUps"),
    enabled: can("VIEW_LEADS"),
    refetchInterval: 5 * 60_000,
    refetchOnWindowFocus: true,
  });

  // Administrators also see what the team has missed or has due today (worked out live by the server, so nothing repeats).
  const team = useQuery({
    queryKey: ["admin-follow-alerts"],
    queryFn: () => api<AdminFollowAlerts>("getAdminFollowUpAlerts", {}),
    enabled: isAdmin,
    refetchInterval: 5 * 60_000,
    staleTime: 60_000,
  });

  const mark = useMutation({
    mutationFn: (v: { id: string; status: "READ" | "DONE" }) =>
      api<FollowUpList>("setFollowUpNotification", { business_id: v.id, status: v.status }),
    onMutate: async (v) => {
      await queryClient.cancelQueries({ queryKey: ["follow-ups"] });
      const before = queryClient.getQueryData<FollowUpList>(["follow-ups"]);
      if (before) {
        queryClient.setQueryData<FollowUpList>(["follow-ups"], {
          ...before,
          items: before.items.filter((i) => v.status !== "DONE" || i.business_id !== v.id).map((i) => (i.business_id === v.id ? { ...i, read: true } : i)),
        });
      }
      return { before };
    },
    onSuccess: (list) => queryClient.setQueryData(["follow-ups"], list),
    onError: (e, _v, context) => { if (context?.before) queryClient.setQueryData(["follow-ups"], context.before); showError(e); },
  });

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);

  // Notification history: due and finished follow-ups, newest date first (the server drops finished ones after a week).
  const all = [
    ...(q.data?.items ?? []).map((i) => ({ i, done: false })),
    ...(q.data?.done ?? []).map((i) => ({ i, done: true })),
  ].sort((a, b) => (a.i.follow_up_date < b.i.follow_up_date ? 1 : a.i.follow_up_date > b.i.follow_up_date ? -1 : 0));
  const teamMissed = team.data?.missed_count ?? 0;
  // Team misses the admin has already looked at (kept on this device); the badge counts only new ones.
  const seenKey = "blf.seenTeamMissed";
  const [seen, setSeen] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem(seenKey) || "[]"); } catch { return []; } });
  const teamIds = (team.data?.missed ?? []).map((m) => m.follow_up_id);
  const teamNew = teamMissed > teamIds.length ? teamMissed - teamIds.length + teamIds.filter((id) => !seen.includes(id)).length : teamIds.filter((id) => !seen.includes(id)).length;
  const unreadItems = all.filter((e) => !e.done && !e.i.read);
  const unread = unreadItems.length + teamNew + complaints.length;
  const counts: Record<Tab, number> = {
    all: all.length,
    missed: all.filter((e) => !e.done && e.i.overdue).length,
    today: all.filter((e) => !e.done && !e.i.overdue).length,
    done: all.filter((e) => e.done).length,
  };
  const shownRows = all.filter((e) => tab === "all" || (tab === "done" ? e.done : tab === "missed" ? !e.done && e.i.overdue : !e.done && !e.i.overdue));
  const [marking, setMarking] = useState(false);
  function markTeamSeen() {
    const next = Array.from(new Set([...seen, ...teamIds])).slice(-200);
    setSeen(next);
    try { localStorage.setItem(seenKey, JSON.stringify(next)); } catch { /* storage unavailable */ }
  }
  function openTeam() {
    setOpen(false);
    markTeamSeen();
    navigate("/");
    // Already on Overview: nothing changes on screen, so bring the team panel into view.
    const go = (n: number) => { const el = document.getElementById("team-pulse"); if (el) { el.scrollIntoView({ behavior: "smooth", block: "center" }); } else if (n > 0) setTimeout(() => go(n - 1), 150); };
    setTimeout(() => go(10), 100);
  }
  async function markAllRead() {
    setMarking(true);
    markTeamSeen();
    try { for (const e of unreadItems) await mark.mutateAsync({ id: e.i.business_id, status: "READ" }); } catch { /* shown by onError */ } finally { setMarking(false); }
  }

  function view(item: FollowUpItem) {
    setOpen(false);
    if (!item.read) mark.mutate({ id: item.business_id, status: "READ" });
    prefetchLead(queryClient, item.business_id);
    // Admins see it on the Overview (the Qualified Leads popup, lead panel on top); everyone else on the Leads page.
    if (isAdmin) navigate("/", { state: { openLead: item.business_id } });
    else navigate(`/leads?lead=${encodeURIComponent(item.business_id)}`);
  }

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="true"
        aria-label={unread ? `Follow-up reminders: ${unread} unread` : "Follow-up reminders"}
        className={clsx("relative rounded-full p-2 text-white/80 transition-colors duration-150 hover:bg-white/10 hover:text-white active:bg-white/15", focusRing, open && "bg-white/10 text-white")}
      >
        <Bell className="h-[18px] w-[18px]" />
        {unread > 0 && (
          <span className="anim-pop absolute -right-0.5 -top-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-danger-600 px-1 text-[10px] font-semibold text-white ring-2 ring-forest-900">
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Follow-up reminders"
          className="anim-pop card-dark fixed inset-x-3 top-16 z-40 overflow-hidden rounded-card border border-forest-700/60 bg-gradient-to-br from-forest-950 via-forest-900 to-forest-800 text-white shadow-pop sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-[26rem]"
        >
          <div className="flex items-center justify-between gap-2 bg-gradient-to-r from-forest-950 to-forest-800 px-4 py-3">
            <p className="text-[13px] font-semibold text-white">Follow-up reminders{unread > 0 && <span className="ml-2 rounded-full bg-gold-400 px-2 py-0.5 text-[11px] font-semibold text-forest-950">{unread} new</span>}</p>
            {(unreadItems.length > 0 || teamNew > 0) && (
              <button type="button" onClick={markAllRead} disabled={marking} className="text-[11px] font-medium text-gold-200 hover:text-white disabled:opacity-50">{marking ? "Marking…" : "Mark All as Read"}</button>
            )}
          </div>

          {all.length > 0 && (
            <div className="flex gap-1.5 border-b border-ink-100 px-3 py-2" role="tablist" aria-label="Filter reminders">
              {TABS.map((t) => (
                <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}
                  className={clsx("rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors", tab === t.id ? "bg-forest-900 text-white" : "bg-ink-100 text-ink-600 hover:bg-ink-200")}>
                  {t.label} <span className="opacity-70">{counts[t.id]}</span>
                </button>
              ))}
            </div>
          )}

          <div className="max-h-[26rem] min-h-40 overflow-y-auto">
            {complaints.map((t) => (
              <button key={t.thread_id} type="button" onClick={() => { setOpen(false); openSupport(t.thread_id); }} className="flex w-full items-center justify-between gap-2 border-b border-ink-100 bg-gold-200/20 px-4 py-2.5 text-left text-xs hover:bg-ink-50">
                <span className="min-w-0 truncate text-ink-800"><b className="font-semibold">Feedback:</b> {t.user_name || t.user_email}{t.company_name && ` · ${t.company_name}`}</span>
                <span className="shrink-0 rounded-full bg-danger-600 px-2 py-0.5 text-[10.5px] font-semibold text-white">{t.unread} new</span>
              </button>
            ))}
            {isAdmin && team.data && (teamMissed > 0 || team.data.due_today_count > 0) && (
              <button type="button" onClick={openTeam} className="flex w-full items-center justify-between gap-2 border-b border-danger-100 bg-danger-50/60 px-4 py-2.5 text-xs hover:bg-danger-50">
                <span className="text-ink-800"><b className="font-semibold">Team:</b> {teamMissed} missed · {team.data.due_today_count} due today</span>
              </button>
            )}
            {q.isPending ? (
              <p className="px-4 py-8 text-center text-xs text-ink-500">Loading reminders…</p>
            ) : q.isError ? (
              <div className="space-y-2 px-4 py-6 text-center">
                <p className="text-sm text-danger-600">Could not load reminders: {q.error.message}</p>
                <Button size="sm" onClick={() => q.refetch()}>Retry</Button>
              </div>
            ) : q.data?.disabled ? (
              <p className="px-4 py-8 text-center text-sm text-ink-500">
                Dashboard reminders are turned off.{" "}
                <Link to="/settings" onClick={() => setOpen(false)} className="font-medium text-brand-600 hover:underline">Change in Scheduler</Link>
              </p>
            ) : shownRows.length === 0 ? (
              <div className="px-4 py-10 text-center">
                <CheckCircle2 className="mx-auto h-8 w-8 text-success-500" />
                <p className="mt-2 text-sm font-medium text-ink-800">You're All Caught Up</p>
                <p className="text-xs text-ink-500">{all.length ? "Nothing here in this view." : "New follow-ups will appear here."}</p>
              </div>
            ) : (
              <ul className="divide-y divide-ink-100">
                {shownRows.map(({ i: item, done }) => {
                  const fresh = !done && !item.read;
                  const status = done ? { label: "Done", cls: "bg-success-50 text-success-700" } : item.overdue ? { label: "Missed", cls: "bg-danger-50 text-danger-700" } : { label: "Today", cls: "bg-gold-200/60 text-gold-600" };
                  return (
                    <li key={entryKey(item, done)}>
                      <button type="button" onClick={() => view(item)} className={clsx("group relative flex w-full items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-ink-50", fresh && "bg-gold-200/20")}>
                        {fresh && <span aria-label="Unread" className="absolute left-1.5 top-5 h-1.5 w-1.5 rounded-full bg-gold-500" />}
                        <span className={clsx("mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full", status.cls)}>
                          {done ? <CheckCircle2 className="h-4 w-4" /> : item.overdue ? <AlertTriangle className="h-4 w-4" /> : <Clock className="h-4 w-4" />}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center justify-between gap-2">
                            <span className={clsx("truncate text-[13px] text-ink-900", fresh ? "font-semibold" : "font-medium")}>{item.business_name || item.business_id}</span>
                            <span className={clsx("shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-semibold", status.cls)}>{status.label}</span>
                          </span>
                          <span className="mt-0.5 block truncate text-[11px] text-ink-500">{formatDay(item.follow_up_date)}{item.category && " · " + item.category}{item.phone && " · " + item.phone}</span>
                          {item.remarks && <span className="mt-1 line-clamp-2 block whitespace-pre-line text-xs text-ink-700">{item.remarks}</span>}
                        </span>
                        <ChevronRight className="mt-2 h-4 w-4 shrink-0 text-ink-300 transition-transform group-hover:translate-x-0.5 group-hover:text-brand-500" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          <p className="border-t border-ink-100 px-4 py-1.5 text-center text-[11px] text-ink-400">Click a reminder to open the lead · cleared after one week</p>
        </div>
      )}
    </div>
  );
}
