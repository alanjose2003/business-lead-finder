import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import clsx from "clsx";
import { Bell, Check, CheckCheck, ExternalLink } from "lucide-react";
import { api } from "../lib/api";
import { formatDay } from "../lib/format";
import type { FollowUpItem, FollowUpList } from "../lib/types";
import { Badge, Button, showError } from "./ui";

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

  const q = useQuery({
    queryKey: ["follow-ups"],
    queryFn: () => api<FollowUpList>("listFollowUps"),
    refetchInterval: 5 * 60_000,
    refetchOnWindowFocus: true,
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

  const unread = q.data?.unread ?? 0;
  const items = q.data?.items ?? [];

  function view(item: FollowUpItem) {
    setOpen(false);
    if (!item.read) mark.mutate({ id: item.business_id, status: "READ" });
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
        className="relative rounded-full p-2 text-slate-600 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
      >
        <Bell className="h-5 w-5" />
        {unread > 0 && (
          <span className="absolute -right-0.5 -top-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-red-600 px-1 text-[11px] font-semibold text-white">
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Follow-up reminders"
          className="anim-pop fixed inset-x-3 top-16 z-40 rounded-xl border border-slate-200 bg-white shadow-xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-96"
        >
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
            <div>
              <p className="text-sm font-semibold text-slate-900">Follow-up reminders</p>
              <p className="text-xs text-slate-500">Leads whose follow-up date is today or overdue.</p>
            </div>
          </div>

          <div className="max-h-[70vh] overflow-y-auto">
            {q.isPending ? (
              <p className="px-4 py-6 text-center text-sm text-slate-500">Loading reminders…</p>
            ) : q.isError ? (
              <div className="space-y-2 px-4 py-5 text-center">
                <p className="text-sm text-red-600">Could not load reminders: {q.error.message}</p>
                <Button size="sm" onClick={() => q.refetch()}>Retry</Button>
              </div>
            ) : q.data?.disabled ? (
              <p className="px-4 py-6 text-center text-sm text-slate-500">
                Dashboard reminders are turned off.{" "}
                <Link to="/settings" onClick={() => setOpen(false)} className="font-medium text-indigo-600 hover:underline">Change in Settings</Link>
              </p>
            ) : items.length === 0 ? (
              <p className="px-4 py-6 text-center text-sm text-slate-500">No follow-ups due. You're all caught up.</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {items.map((item) => (
                  <li key={item.business_id} className={clsx("space-y-2 px-4 py-3", !item.read && "bg-indigo-50/50")}>
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => view(item)}
                        className="min-w-0 text-left text-sm font-semibold text-slate-900 hover:text-indigo-700 hover:underline"
                      >
                        {item.business_name || item.business_id}
                      </button>
                      {item.overdue ? <Badge tone="red">Overdue</Badge> : <Badge tone="indigo">Today</Badge>}
                    </div>
                    <p className="text-xs text-slate-500">
                      Follow up on {formatDay(item.follow_up_date)}
                      {item.category && <> · {item.category}</>}
                      {item.phone && <> · {item.phone}</>}
                    </p>
                    {item.remarks && <p className="line-clamp-2 whitespace-pre-line text-sm text-slate-700">{item.remarks}</p>}
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" variant="primary" icon={<ExternalLink className="h-3.5 w-3.5" />} onClick={() => view(item)}>
                        View lead
                      </Button>
                      {!item.read && (
                        <Button size="sm" icon={<Check className="h-3.5 w-3.5" />} disabled={mark.isPending}
                          onClick={() => mark.mutate({ id: item.business_id, status: "READ" })}>
                          Mark read
                        </Button>
                      )}
                      <Button size="sm" variant="ghost" icon={<CheckCheck className="h-3.5 w-3.5" />} disabled={mark.isPending}
                        onClick={() => mark.mutate({ id: item.business_id, status: "DONE" })}>
                        Done
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <p className="border-t border-slate-100 px-4 py-2 text-xs text-slate-500">
            Done hides a reminder until its date changes. To stop reminders, turn the lead's alert off.
          </p>
        </div>
      )}
    </div>
  );
}
