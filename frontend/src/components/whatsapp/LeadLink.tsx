import { useState } from "react";
import { Link } from "react-router-dom";
import { Link2, Link2Off, Search } from "lucide-react";
import { Badge, Button, Dialog, Input, Skeleton, showError } from "../ui";
import { useDebounced } from "../../lib/hooks";
import { humanize } from "../../lib/format";
import { useLeadSearch, useLeadsForNumber, useLinkLead, type LeadSummary, type WaConversation } from "../../lib/whatsapp";

/** Link a conversation to a lead (or correct / remove the link). The chat history is never touched. */
export function LinkLeadDialog({ open, onClose, conversation }: { open: boolean; onClose: () => void; conversation: WaConversation }) {
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<LeadSummary | null>(null);
  const term = useDebounced(q, 300);
  const search = useLeadSearch(term);
  const sameNumber = useLeadsForNumber(open ? conversation.waId : "");
  const link = useLinkLead();

  const close = () => { setQ(""); setPicked(null); onClose(); };
  const save = (leadId: string) => link.mutate({ conversation: conversation.key, leadId }, { onSuccess: close, onError: showError });
  const rows = (list: LeadSummary[] | undefined, empty: string) => !list?.length
    ? <p className="px-3 py-3 text-xs text-ink-500">{empty}</p>
    : <ul className="divide-y divide-ink-100">{list.map(l => (
      <li key={l.id}>
        <button type="button" onClick={() => setPicked(l)} className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left hover:bg-ink-50">
          <span className="min-w-0"><span className="block truncate text-sm font-medium text-ink-900">{l.name}</span>
            <span className="block truncate text-xs text-ink-500">{[l.phone, l.category, l.city].filter(Boolean).join(" · ")}</span></span>
          <Badge tone="slate">{humanize(l.status)}</Badge>
        </button>
      </li>
    ))}</ul>;

  return (
    <Dialog open={open} onClose={close} title="Link to lead" description={`Chat with ${conversation.name || "+" + conversation.waId}`}
      footer={<>
        {conversation.leadId && <Button className="mr-auto" icon={<Link2Off className="h-4 w-4" />} loading={link.isPending} onClick={() => save("")}>Unlink</Button>}
        <Button onClick={close}>Cancel</Button>
        <Button variant="success" icon={<Link2 className="h-4 w-4" />} disabled={!picked} loading={link.isPending} onClick={() => picked && save(picked.id)}>
          {conversation.leadId ? "Change link" : "Link"}
        </Button>
      </>}>
      <div className="space-y-4">
        {conversation.leadId && (
          <p className="rounded-control bg-success-50 px-3 py-2 text-sm text-success-700">Now linked to <strong>{conversation.leadName}</strong>.</p>
        )}
        {picked ? (
          <div className="space-y-2 rounded-control border border-ink-200 p-3 text-sm">
            <div className="font-medium text-ink-900">Link this chat to {picked.name}?</div>
            <div className="text-ink-600">{[picked.phone, picked.category, picked.city].filter(Boolean).join(" · ")}</div>
            <div className="text-xs text-ink-500">Messages stay in this chat. The lead's own details are not changed.</div>
            <button type="button" className="text-xs text-brand-600 hover:underline" onClick={() => setPicked(null)}>Choose a different lead</button>
          </div>
        ) : (
          <>
            {conversation.waId && (
              <div>
                <div className="mb-1 text-xs font-medium uppercase tracking-wide text-ink-500">Leads with +{conversation.waId}</div>
                <div className="rounded-control border border-ink-200">{sameNumber.isLoading ? <Skeleton className="m-3 h-8" /> : rows(sameNumber.data, "No lead has this number.")}</div>
              </div>
            )}
            <div>
              <div className="relative mb-2"><Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-ink-400" />
                <Input value={q} onChange={e => setQ(e.target.value)} placeholder="Search leads by name or phone" className="pl-9" /></div>
              {term.trim().length >= 2 && <div className="rounded-control border border-ink-200">{search.isLoading ? <Skeleton className="m-3 h-8" /> : rows(search.data, "No lead found.")}</div>}
            </div>
          </>
        )}
        {conversation.leadId && <Link to={`/leads?lead=${encodeURIComponent(conversation.leadId)}`} className="text-xs text-brand-600 hover:underline">Open the linked lead</Link>}
      </div>
    </Dialog>
  );
}
