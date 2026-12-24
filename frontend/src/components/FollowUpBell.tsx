import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import clsx from "clsx";
import { Bell, ExternalLink } from "lucide-react";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { formatDay } from "../lib/format";
import type { FollowUpItem, FollowUpList } from "../lib/types";
import type { AdminFollowAlerts } from "../lib/team";
import { Badge, Button, focusRing, showError } from "./ui";
import { prefetchLead } from "../lib/queries";

const entryKey = (i: FollowUpItem, done: boolean) => `${i.business_id}|${i.follow_up_date}|${done ? "done" : "due"}`;

/**
 * Due follow-ups for the signed-in user's alerts (follow-up date today or
 * earlier, alert on, not marked done). The list comes from the sheet, so it is
 * the same on every device and after a refresh; emails are sent by the
 * server's hourly job, not by this component.
 */
export default function FollowUpBell() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { can, isAdmin } = useAuth();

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
    onSuccess: (list) => queryClient.setQueryData(["follow-ups"], list),
    onError: showError,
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
  const days = Array.from(new Set(all.map((e) => e.i.follow_up_date)));
  const teamMissed = team.data?.missed_count ?? 0;
  const unread = all.filter((e) => !e.done && !e.i.read).length + teamMissed;

  function view(item: FollowUpItem) {
    setOpen(false);
    if (!item.read) mark.mutate({ id: item.business_id, status: "READ" });
    prefetchLead(queryClient, item.business_id);
    navigate(`/leads?lead=${encodeURIComponent(item.business_id)}`);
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
          className="anim-pop fixed inset-x-3 top-16 z-40 rounded-card border border-ink-200 bg-white shadow-pop sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-96"
        >
          <div className="flex items-center justify-between gap-2 border-b border-ink-100 px-4 py-3">
            <div>
              <p className="flex items-center gap-2 text-[13px] font-semibold text-ink-900">Follow-up reminders {unread > 0 && <Badge tone="red">{unread} unread</Badge>}</p>
            </div>
          </div>

          <div className="h-80 overflow-y-auto">
            {isAdmin && team.data && (teamMissed > 0 || team.data.due_today_count > 0) && (
              <section className="border-b border-ink-100 bg-danger-50/40 px-4 py-2">
                <h3 className="text-[11px] font-semibold uppercase tracking-wide text-ink-500">Team follow-ups</h3>
                <ul className="mt-1 space-y-1">
                  {team.data.missed.slice(0, 5).map((m) => (
                    <li key={m.follow_up_id} className="flex items-start justify-between gap-2 text-xs">
                      <span className="min-w-0 truncate"><b className="font-medium text-ink-800">{m.assigned_to_name}</b> missed {m.business_name || m.lead_id}</span>
                      <Badge tone="red">{m.days_overdue} day{m.days_overdue === 1 ? "" : "s"}</Badge>
                    </li>
                  ))}
                </ul>
                <p className="mt-1 text-[11px] text-ink-600">
                  {teamMissed} missed · {team.data.due_today_count} due today ·{" "}
                  <Link to="/" onClick={() => setOpen(false)} className="font-medium text-brand-600 hover:underline">Open Overview</Link>
                </p>
              </section>
            )}
            {q.isPending ? (
              <p className="px-4 py-6 text-center text-xs text-ink-500">Loading reminders…</p>
            ) : q.isError ? (
              <div className="space-y-2 px-4 py-5 text-center">
                <p className="text-sm text-danger-600">Could not load reminders: {q.error.message}</p>
                <Button size="sm" onClick={() => q.refetch()}>Retry</Button>
              </div>
            ) : q.data?.disabled ? (
              <p className="px-4 py-6 text-center text-sm text-ink-500">
                Dashboard reminders are turned off.{" "}
                <Link to="/settings" onClick={() => setOpen(false)} className="font-medium text-brand-600 hover:underline">Change in Scheduler</Link>
              </p>
            ) : all.length === 0 ? (
              <p className="px-4 py-6 text-center text-xs text-ink-500">No notifications. You're all caught up.</p>
            ) : (
              <div>
                {days.map((day) => (
                  <section key={day}>
                    <h3 className="sticky top-0 z-10 border-b border-ink-100 bg-ink-50 px-4 py-1 text-[11px] font-semibold uppercase tracking-wide text-ink-500">{formatDay(day)}</h3>
                    <ul className="divide-y divide-ink-100">
                      {all.filter((e) => e.i.follow_up_date === day).map(({ i: item, done }) => (
                        <li
                          key={entryKey(item, done)}
                          className={clsx(
                            "relative space-y-0.5 px-4 py-2 transition-colors",
                            done || item.read ? "bg-white" : "bg-brand-50/60 before:absolute before:inset-y-3 before:left-0 before:w-[3px] before:rounded-r-full before:bg-brand-600",
                          )}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => view(item)}
                              className={clsx("flex min-w-0 items-center gap-2 text-left text-xs hover:text-brand-600 hover:underline", done || item.read ? "font-medium text-ink-700" : "font-semibold text-ink-900")}
                            >
                              {!done && !item.read && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-brand-600" aria-label="Unread" />}
                              <span className="truncate">{item.business_name || item.business_id}</span>
                            </button>
                            {done ? <Badge tone="green">Done</Badge> : item.overdue ? <Badge tone="red">Missed</Badge> : <Badge tone="indigo">Today</Badge>}
                          </div>
                          <p className="tabular text-[11px] text-ink-500">
                            {item.category}{item.category && item.phone && " · "}{item.phone}
                          </p>
                          {item.remarks && <p className="line-clamp-2 whitespace-pre-line text-[11px] text-ink-700">{item.remarks}</p>}
                          <div className="pt-0.5">
                            <Button size="sm" variant="primary" icon={<ExternalLink className="h-3.5 w-3.5" />} onClick={() => view(item)}>
                              View lead
                            </Button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
            )}
          </div>
          <p className="border-t border-ink-100 px-4 py-1.5 text-[11px] text-ink-500">Old notifications are cleared after one week.</p>
        </div>
      )}
    </div>
  );
}
