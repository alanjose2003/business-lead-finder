import { useEffect, useState } from "react";
import clsx from "clsx";
import { Bell } from "lucide-react";
import { useAuth } from "../lib/auth";
import { openSupport, useSupport, when } from "../lib/support";
import { focusRing } from "./ui";

/** The parent dashboard's bell: complaint alerts, new ones first. Choosing one opens it in the support panel. */
export default function SupportBell() {
  const { supportDesk, isParent } = useAuth();
  const [open, setOpen] = useState(false);
  const q = useSupport();
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [open]);
  if (!supportDesk && !isParent) return null;

  const unread = q.data?.unread ?? 0;
  const alerts = [...(q.data?.threads ?? [])].sort((a, b) => Number(b.unread > 0) - Number(a.unread > 0));
  const note = (text: string) => <p className="px-4 py-8 text-center text-xs text-ink-500">{text}</p>;
  return (
    <div className="relative">
      <button type="button" onClick={() => setOpen(o => !o)} aria-label={unread ? `Feedback alerts: ${unread} new` : "Feedback alerts"} aria-haspopup="true" aria-expanded={open} title="Feedback Alerts"
        className={clsx("relative rounded-full p-2 text-white/80 hover:bg-white/10 hover:text-white", focusRing, open && "bg-white/10 text-white")}>
        <Bell className="h-[18px] w-[18px]" />
        {unread > 0 && <span className="anim-pop absolute -right-0.5 -top-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-danger-600 px-1 text-[10px] font-semibold text-white ring-2 ring-forest-900">{unread > 9 ? "9+" : unread}</span>}
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
          <div role="dialog" aria-label="Feedback alerts" className="anim-pop card-dark fixed inset-x-3 top-16 z-40 overflow-hidden rounded-card border border-forest-700/60 bg-gradient-to-br from-forest-950 via-forest-900 to-forest-800 text-white shadow-pop sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-80">
            <p className="border-b border-white/10 px-4 py-3 text-[13px] font-semibold">
              Feedback alerts{unread > 0 && <span className="ml-2 rounded-full bg-gold-400 px-2 py-0.5 text-[11px] text-forest-950">{unread} new</span>}
            </p>
            <div className="max-h-80 overflow-y-auto">
              {supportDesk === undefined ? note("Publish the latest Apps Script to receive feedback alerts.")
                : q.isError ? note("Could not load feedbacks.")
                : !q.data ? note("Loading…")
                : !alerts.length ? note("No feedbacks yet.")
                : (
                  <ul className="divide-y divide-white/10">
                    {alerts.map(t => (
                      <li key={t.thread_id}>
                        <button type="button" onClick={() => { setOpen(false); openSupport(t.thread_id); }} className={clsx("flex w-full items-start gap-2 px-4 py-2.5 text-left hover:bg-white/10", t.unread > 0 && "bg-gold-400/10")}>
                          <span className="min-w-0 flex-1">
                            <span className={clsx("block truncate text-[13px]", t.unread ? "font-semibold" : "text-white/80")}>{t.user_name || t.user_email}{t.company_name && ` · ${t.company_name}`}</span>
                            <span className="block truncate text-[11px] text-white/60">{t.messages[t.messages.length - 1]?.body}</span>
                            <span className="block text-[10px] text-white/45">{when(t.last_at)}</span>
                          </span>
                          {t.unread > 0 && <span className="shrink-0 rounded-full bg-danger-600 px-2 py-0.5 text-[10.5px] font-semibold">{t.unread} new</span>}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
