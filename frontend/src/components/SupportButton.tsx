import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { ArrowLeft, Copy, Headset, MapPin, Phone } from "lucide-react";
import { toast } from "sonner";
import { api } from "../lib/api";
import { useLock } from "../lib/hooks";
import { useAuth } from "../lib/auth";
import { OPEN_SUPPORT, useSupport, when, type SupportData, type SupportThread } from "../lib/support";
import { Button, Dialog, focusRing, showError } from "./ui";

const badge = "absolute -right-0.5 -top-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-danger-600 px-1 text-[10px] font-semibold text-white ring-2 ring-forest-900";

/**
 * Help and contact, next to the account menu. Users write to Creztio here and read the answers;
 * Creztio's desk reads and answers every complaint. A red number and a pop-up message tell each side when something new arrives.
 */
export default function SupportButton() {
  const { support, supportDesk, isParent } = useAuth();
  const [open, setOpen] = useState(false);
  const [threadId, setThreadId] = useState("");
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const client = useQueryClient();
  const q = useSupport();
  const data = q.data;
  const unread = data?.unread ?? 0;
  const threads = data?.threads ?? [];
  // A user has one conversation; the desk picks one from the list.
  const thread: SupportThread | undefined = supportDesk ? threads.find(t => t.thread_id === threadId) : threads[0];

  const save = (d: SupportData) => client.setQueryData(["support"], d);
  const send = useMutation({
    mutationFn: (v: { message: string; thread_id?: string; key: string }) => api<SupportData>("sendSupportMessage", { message: v.message, thread_id: v.thread_id }),
    onSuccess: (d, v) => { save(d); setDrafts(x => ({ ...x, [v.key]: "" })); },
    onError: showError, // the draft stays
  });
  const read = useMutation({ mutationFn: (id: string) => api<SupportData>("markSupportRead", { thread_id: id }), onSuccess: save });

  // Opening a conversation reads it.
  const unreadHere = open && thread?.unread ? thread.thread_id : "";
  const markRead = read.mutate;
  useEffect(() => { if (unreadHere) markRead(unreadHere); }, [unreadHere, markRead]);

  // Alert when something new arrives (not for what was already waiting when the page opened).
  const before = useRef<number | null>(null);
  useEffect(() => {
    if (!data) return;
    if (before.current !== null && data.unread > before.current) {
      const t = data.threads.find(x => x.unread > 0);
      toast.info(data.desk ? `New feedback from ${t?.user_name || t?.user_email || "a user"}` : "You have a reply to your feedback");
    }
    before.current = data.unread;
  }, [data]);

  useEffect(() => {
    const show = (e: Event) => { setThreadId((e as CustomEvent<string>).detail); setOpen(true); };
    window.addEventListener(OPEN_SUPPORT, show);
    return () => window.removeEventListener(OPEN_SUPPORT, show);
  }, []);
  const bottom = useRef<HTMLDivElement>(null);
  const count = thread?.messages.length;
  useEffect(() => { if (open && count) bottom.current?.scrollIntoView({ block: "nearest" }); }, [open, thread?.thread_id, count]);

  const copy = (text: string) => void navigator.clipboard.writeText(text).then(() => toast.success("Number copied"), () => toast.error("Could not copy"));
  const key = supportDesk ? threadId : "mine";
  const draft = drafts[key] ?? "";
  const once = useLock();
  const submit = () => { if (draft.trim()) once(done => send.mutate({ message: draft.trim(), thread_id: supportDesk ? threadId : undefined, key }, { onSettled: done })); };

  const conversation = thread && (
    <div className="space-y-2">
      {thread.messages.map(m => {
        const own = m.from_support === Boolean(supportDesk);
        return (
          <div key={m.message_id} className={clsx("flex", own && "justify-end")}>
            <div className={clsx("max-w-[85%] rounded-card px-3 py-2", own ? "bg-gold-400/15" : "bg-white/10")}>
              <p className="whitespace-pre-wrap break-words text-[13px] text-white/90">{m.body}</p>
              <p className="mt-0.5 text-[10.5px] text-white/50">{own ? "You" : m.sender_name} · {when(m.created_at)}</p>
            </div>
          </div>
        );
      })}
    </div>
  );

  const label = supportDesk ? "Write a reply" : "Write your feedback";
  // Only where there is somewhere to send it: a user on a current server, or the desk inside a conversation.
  const composer = (supportDesk === false || (supportDesk && thread)) ? (
    <div className="card-dark w-full rounded-card border border-forest-700/60 bg-gradient-to-br from-forest-950 via-forest-900 to-forest-800 p-3 text-white">
      <textarea value={draft} onChange={e => setDrafts(x => ({ ...x, [key]: e.target.value }))} rows={3} maxLength={2000} aria-label={label} placeholder={label}
        onKeyDown={e => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) submit(); }}
        className={clsx("w-full resize-none rounded-control border border-white/15 bg-white/5 px-3 py-2 text-[13px] text-white placeholder:text-white/45", focusRing)} />
      <div className="mt-1.5 flex justify-end"><Button size="sm" variant="primary" onClick={submit} disabled={!draft.trim() || send.isPending}>{send.isPending ? "Sending…" : "Send"}</Button></div>
    </div>
  ) : undefined;

  const note = (text: string) => <p className="py-10 text-center text-[13px] text-white/55">{text}</p>;

  return (
    <div className="relative flex items-center">
      <button type="button" onClick={() => setOpen(true)} aria-label="Feedbacks" aria-haspopup="dialog" aria-expanded={open} title="We Are Here to Help"
        className={clsx("support-button relative grid h-9 w-9 place-items-center rounded-full text-gold-200 hover:bg-white/10", focusRing, open && "bg-white/10")}>
        <span aria-hidden className="support-glow pointer-events-none absolute inset-0.5 rounded-full bg-gold-400/15 shadow-[0_0_12px_rgb(216_189_130/0.55)] ring-1 ring-gold-400/60" />
        <Headset className="relative h-[18px] w-[18px]" />
        {unread > 0 && <span className={badge}>{unread > 9 ? "9+" : unread}</span>}
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} size="md" footer={composer}
        title="Feedbacks"
        description={supportDesk || isParent ? "Read and reply to feedbacks." : `Send your feedback to ${support?.name || "Creztio"}.`}>
        <div className="card-dark rounded-card border border-forest-700/60 bg-gradient-to-br from-forest-950 via-forest-900 to-forest-800 p-3 text-white">
          {supportDesk ? (
            thread ? (
              <>
                <div className="mb-3 flex items-center gap-2 border-b border-white/10 pb-2.5">
                  <button type="button" onClick={() => setThreadId("")} aria-label="All feedbacks" className={clsx("rounded-full p-1.5 text-white/80 hover:bg-white/10", focusRing)}><ArrowLeft className="h-4 w-4" /></button>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-gold-200">{thread.user_name || thread.user_email}</p>
                    <p className="truncate text-[11px] text-white/55">{thread.company_name ? `${thread.company_name} · ` : ""}{thread.user_email}</p>
                  </div>
                </div>
                {conversation}
              </>
            ) : !threads.length ? note(q.isError ? "Could not load feedbacks." : q.isPending ? "Loading…" : "No feedbacks yet.") : (
              <ul className="space-y-1.5">
                {threads.map(t => (
                  <li key={t.thread_id}>
                    <button type="button" onClick={() => setThreadId(t.thread_id)} className={clsx("flex w-full items-center gap-2 rounded-control border border-white/10 px-3 py-2.5 text-left hover:bg-white/10", focusRing, t.unread > 0 && "bg-gold-400/10")}>
                      <span className="min-w-0 flex-1">
                        <span className={clsx("block truncate text-[13px] text-white/90", t.unread && "font-semibold")}>{t.user_name || t.user_email}{t.company_name && <span className="font-normal text-white/55"> · {t.company_name}</span>}</span>
                        <span className="block truncate text-[12px] text-white/55">{t.messages[t.messages.length - 1]?.body}</span>
                        <span className="block text-[10.5px] text-white/40">{when(t.last_at)}</span>
                      </span>
                      {t.unread > 0 && <span className="shrink-0 rounded-full bg-danger-600 px-2 py-0.5 text-[10.5px] font-semibold text-white">{t.unread} new</span>}
                    </button>
                  </li>
                ))}
              </ul>
            )
          ) : isParent ? note("Publish the latest Apps Script to see and reply to feedbacks.") : (
            <>
              {support?.phone && (
                <div className="flex items-center gap-1">
                  <a href={`tel:${support.phone.replace(/[^+0-9]/g, "")}`} className={clsx("flex min-w-0 flex-1 items-center gap-2 rounded-control py-1 text-sm text-white/90 hover:text-gold-200", focusRing)}>
                    <Phone className="h-4 w-4 shrink-0 text-gold-400" />{support.phone}
                  </a>
                  <button type="button" onClick={() => copy(support.phone)} aria-label="Copy phone number" title="Copy"
                    className={clsx("grid h-7 w-7 place-items-center rounded-full text-white/60 hover:bg-white/10", focusRing)}><Copy className="h-3.5 w-3.5" /></button>
                </div>
              )}
              {support?.address && <p className="mt-1.5 flex gap-2 text-xs text-white/70"><MapPin className="h-4 w-4 shrink-0 text-gold-400" />{support.address}</p>}
              {!support?.phone && !support?.address && <p className="text-xs text-white/60">Contact details are not added yet.</p>}
              {thread && <div className="mt-3 border-t border-white/10 pt-3">{conversation}</div>}
            </>
          )}
          <div ref={bottom} />
        </div>
      </Dialog>
    </div>
  );
}
