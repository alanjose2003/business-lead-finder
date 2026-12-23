import { useState } from "react";
import { Link } from "react-router-dom";
import { MessageCircle } from "lucide-react";
import { Badge, Skeleton } from "../ui";
import { useLeadActivity, type LeadActivity } from "../../lib/whatsapp";
import { LeadChatWindow } from "./Chat";
import type { Lead } from "../../lib/types";

const when = (ms: number) => ms ? new Date(ms).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—";

/** Prominent button in the Business Information popup: opens the lead's chat in a window over this page. */
export function WhatsAppChatButton({ lead }: { lead: Lead }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-control bg-[#25D366] px-4 text-sm font-semibold text-white shadow-card transition hover:bg-[#1ebe5b]"
      >
        <MessageCircle className="h-4 w-4" />WhatsApp Chat
      </button>
      <LeadChatWindow lead={lead} open={open} onClose={() => setOpen(false)} />
    </>
  );
}

/** What is stored about this lead's WhatsApp conversation (read-only; nothing is written to the lead). */
export function LeadWhatsAppActivity({ lead }: { lead: Lead }) {
  const q = useLeadActivity(lead.business_id);
  if (q.isLoading) return <Skeleton className="h-16 w-full" />;
  if (q.isError || !q.data) return <p className="text-xs text-ink-500">WhatsApp activity is not available right now.</p>;
  const a: LeadActivity = q.data;
  if (!a.linked) return <p className="text-sm text-ink-500">No WhatsApp conversation with this lead yet.</p>;
  const row = (label: string, value: string) => (
    <div className="flex justify-between gap-3 text-sm"><dt className="shrink-0 text-ink-500">{label}</dt><dd className="min-w-0 truncate text-right text-ink-800">{value}</dd></div>
  );
  return (
    <dl className="space-y-1.5">
      <div className="flex items-center justify-between text-sm"><dt className="text-ink-500">Conversation</dt>
        <dd className="flex items-center gap-1.5">{a.hasFailed && <Badge tone="red">Send failed</Badge>}{a.unread > 0 && <Badge tone="green">{a.unread} unread</Badge>}<Badge tone={a.status === "Open" ? "green" : "slate"}>{a.status}</Badge></dd></div>
      {row("Last contacted", when(a.lastContactedAt))}
      {row("Last message", when(a.lastMessageAt))}
      {row("Last incoming", a.lastIncoming ? a.lastIncoming.text || "—" : "None")}
      {row("Last outgoing", a.lastOutgoing ? `${a.lastOutgoing.text || "—"}${a.lastOutgoing.status ? " · " + a.lastOutgoing.status : ""}` : "None")}
      <Link to={`/whatsapp?lead=${encodeURIComponent(lead.business_id)}`} className="inline-block pt-1 text-xs font-medium text-brand-600 hover:underline">Open the full conversation</Link>
    </dl>
  );
}
