import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import clsx from "clsx";
import {
  AlertCircle, ArrowLeft, Ban, Building2, Check, CheckCheck, Clock, ExternalLink, FileText, MessageCirclePlus, MessageSquare,
  Search, SendHorizonal, Settings2, ShieldCheck, ShieldQuestion,
} from "lucide-react";
import { ApiError, api } from "../../lib/api";
import { useDebounced } from "../../lib/hooks";
import { splitPhones } from "../../lib/format";
import type { Lead, Paged } from "../../lib/types";
import {
  toWaId, useConsents, useConversations, useRecordConsent, useSend, useTemplates, useThread, useWaSetup, waMeLink,
  type ConsentRecord, type LeadRef, type WaConversation, type WaMessage, type WaStatus, type WaTemplate,
} from "../../lib/whatsapp";
import { Badge, Button, Dialog, EmptyState, ErrorState, Field, Input, Select, Skeleton, showError } from "../ui";

/* ------------------------------ formatting ------------------------------ */

const TZ = "Asia/Kolkata";
const timeFmt = new Intl.DateTimeFormat("en-IN", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const dayFmt = new Intl.DateTimeFormat("en-IN", { timeZone: TZ, day: "numeric", month: "short", year: "numeric" });
const dayKey = (ms: number) => dayFmt.format(new Date(ms));

function shortTime(ms: number) {
  if (!ms) return "";
  return dayKey(ms) === dayKey(Date.now()) ? timeFmt.format(new Date(ms)) : dayFmt.format(new Date(ms));
}

function displayName(c: Pick<WaConversation, "name" | "waId" | "key" | "leadName">) {
  return c.leadName || c.name || (c.waId ? "+" + c.waId : "WhatsApp user");
}

function hoursLeft(endsAt: number) {
  const h = Math.max(0, Math.floor((endsAt - Date.now()) / 3_600_000));
  return h >= 1 ? `${h} h` : "less than 1 h";
}

/** WhatsApp ids of a lead's phone numbers (mobiles and +country numbers only). */
function leadWaIds(lead: Lead): string[] {
  return [...new Set(splitPhones(lead.phone).map(p => toWaId(p, lead.country)).filter(Boolean))];
}

/* ------------------------------ inbox ------------------------------ */

type Selection = { kind: "chat"; key: string } | { kind: "lead"; lead: Lead } | null;

/**
 * The WhatsApp inbox: list (chats or leads) + chat. `compact` (the floating panel)
 * shows one of the two at a time; the full page shows both side by side on desktop.
 */
export function Inbox({ compact = false }: { compact?: boolean }) {
  const setup = useWaSetup();
  const conversations = useConversations(Boolean(setup.data?.configured));
  const [selected, setSelected] = useState<Selection>(null);
  const [tab, setTab] = useState<"chats" | "leads">("chats");
  const [newChat, setNewChat] = useState(false);

  if (setup.isLoading) return <div className="space-y-3 p-4">{[0, 1, 2].map(i => <Skeleton key={i} className="h-14 w-full" />)}</div>;
  if (setup.error) return <SetupError error={setup.error} onRetry={() => setup.refetch()} />;
  if (!setup.data?.configured) return <SetupNotice missing={setup.data?.missing ?? []} />;

  /** A lead opens its existing chat when there is one, otherwise the lead view. */
  const openLead = (lead: Lead) => {
    const ids = leadWaIds(lead);
    const existing = (conversations.data ?? []).find(c => ids.includes(c.waId));
    setSelected(existing ? { kind: "chat", key: existing.key } : { kind: "lead", lead });
  };
  const back = () => setSelected(null);

  const list = (
    <div className="flex h-full min-h-0 flex-col bg-white">
      <div className="flex gap-1 border-b border-ink-100 p-2" role="tablist">
        {(["chats", "leads"] as const).map(t => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}
            className={clsx("flex-1 rounded-md px-3 py-1.5 text-sm font-medium", tab === t ? "bg-success-50 text-success-700" : "text-ink-500 hover:bg-ink-50")}>
            {t === "chats" ? "Chats" : "Leads"}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1">
        {tab === "chats"
          ? <ConversationList selected={selected?.kind === "chat" ? selected.key : null} onSelect={key => setSelected({ kind: "chat", key })} onNew={() => setNewChat(true)} />
          : <LeadList selectedId={selected?.kind === "lead" ? selected.lead.business_id : null} conversations={conversations.data ?? []} onSelect={openLead} />}
      </div>
    </div>
  );
  const detail = selected?.kind === "chat"
    ? <ChatThread key={selected.key} convKey={selected.key} onBack={back} showBack={compact} />
    : selected?.kind === "lead"
      ? <LeadPanel key={selected.lead.business_id} lead={selected.lead} onBack={back} showBack={compact} onChatStarted={key => setSelected({ kind: "chat", key })} />
      : <EmptyState icon={<MessageSquare className="h-6 w-6" />} title="Select a chat or a lead" message="Messages that people send to your WhatsApp Business number appear under Chats. Your leads from Google Sheets are under Leads." />;

  return (
    <>
      {compact ? (
        <div className="flex h-full min-h-0 flex-col">{selected ? detail : list}</div>
      ) : (
        <div className="grid h-full min-h-0 md:grid-cols-[340px_1fr]">
          <div className={clsx("min-h-0 border-ink-200 md:border-r", selected && "hidden md:block")}>{list}</div>
          <div className={clsx("min-h-0", !selected && "hidden md:block")}>
            {selected?.kind === "chat"
              ? <ChatThread key={selected.key} convKey={selected.key} onBack={back} showBack />
              : selected?.kind === "lead"
                ? <LeadPanel key={selected.lead.business_id} lead={selected.lead} onBack={back} showBack onChatStarted={key => setSelected({ kind: "chat", key })} />
                : detail}
          </div>
        </div>
      )}
      <TemplateDialog open={newChat} onClose={() => setNewChat(false)} onSent={key => { setNewChat(false); setTab("chats"); setSelected({ kind: "chat", key }); }} />
    </>
  );
}

function SetupError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  if (error instanceof ApiError && error.code === "NOT_DEPLOYED") {
    return <EmptyState icon={<Settings2 className="h-6 w-6" />} title="WhatsApp is not available here" message={error.message} />;
  }
  return <ErrorState error={error} onRetry={onRetry} />;
}

function SetupNotice({ missing }: { missing: string[] }) {
  return (
    <div className="p-5 text-sm text-ink-600">
      <div className="mb-3 flex items-center gap-2 font-semibold text-ink-900"><Settings2 className="h-4 w-4" /> WhatsApp is not set up yet</div>
      <p>Add these environment variables in Netlify (Site configuration → Environment variables), then redeploy:</p>
      <ul className="mt-2 space-y-1">
        {missing.map(m => <li key={m}><code className="rounded bg-ink-100 px-1.5 py-0.5 text-xs">{m}</code></li>)}
      </ul>
      <p className="mt-3">Step-by-step guide: <code className="text-xs">documentation/whatsapp.md</code> in the project.</p>
    </div>
  );
}

function SearchBox({ value, onChange, placeholder, action }: { value: string; onChange: (v: string) => void; placeholder: string; action?: ReactNode }) {
  return (
    <div className="flex items-center gap-2 border-b border-ink-100 p-3">
      <div className="relative flex-1">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
        <Input value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder} className="pl-9" aria-label={placeholder} />
      </div>
      {action}
    </div>
  );
}

/* ------------------------------ chats ------------------------------ */

function ConversationList({ selected, onSelect, onNew }: { selected: string | null; onSelect: (key: string) => void; onNew: () => void }) {
  const { data, isLoading, error, refetch } = useConversations();
  const [q, setQ] = useState("");
  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    const digits = s.replace(/\D/g, "");
    return (data ?? []).filter(c => !s || displayName(c).toLowerCase().includes(s) || (digits && c.waId.includes(digits)));
  }, [data, q]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <SearchBox value={q} onChange={setQ} placeholder="Search chats"
        action={<Button variant="ghost" onClick={onNew} aria-label="New chat with a template" title="New chat (approved template)" icon={<MessageCirclePlus className="h-5 w-5 text-success-600" />} />} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        {isLoading && <div className="space-y-3 p-3">{[0, 1, 2, 3].map(i => <Skeleton key={i} className="h-14 w-full" />)}</div>}
        {error ? <ErrorState error={error} onRetry={() => refetch()} /> : null}
        {data && !filtered.length && (
          <EmptyState title={q ? "No chats match" : "No conversations yet"} message={q ? undefined : "When someone messages your WhatsApp Business number, the chat appears here."} />
        )}
        <ul>
          {filtered.map(c => (
            <li key={c.key}>
              <button
                onClick={() => onSelect(c.key)}
                className={clsx("flex w-full items-center gap-3 border-b border-ink-50 px-3 py-3 text-left hover:bg-ink-50", selected === c.key && "bg-success-50")}
              >
                <Avatar name={displayName(c)} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="truncate text-sm font-medium text-ink-900">{displayName(c)}</span>
                    <span className={clsx("shrink-0 text-xs", c.unread ? "font-semibold text-success-600" : "text-ink-400")}>{shortTime(c.lastMessageAt)}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs text-ink-500">{c.lastDirection === "out" ? "You: " : ""}{c.lastText}</span>
                    {c.unread > 0 && <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-success-500 px-1.5 text-[11px] font-semibold text-white">{c.unread}</span>}
                  </div>
                </div>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/* ------------------------------ leads (Google Sheets) ------------------------------ */

const LEAD_PAGE_SIZE = 50;

function LeadList({ selectedId, conversations, onSelect }: { selectedId: string | null; conversations: WaConversation[]; onSelect: (lead: Lead) => void }) {
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const search = useDebounced(q.trim(), 400);
  useEffect(() => setPage(1), [search]);
  const { data, isLoading, isFetching, error, refetch } = useQuery({
    queryKey: ["leads", "whatsapp", search, page],
    queryFn: () => api<Paged<Lead>>("listLeads", { search, page, pageSize: LEAD_PAGE_SIZE, sortBy: "business_name", sortDir: "asc" }),
    placeholderData: keepPreviousData,
  });
  const chatIds = useMemo(() => new Set(conversations.map(c => c.waId).filter(Boolean)), [conversations]);
  const pages = data ? Math.max(1, Math.ceil(data.total / LEAD_PAGE_SIZE)) : 1;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <SearchBox value={q} onChange={setQ} placeholder="Search leads (name, phone, city)" />
      <div className={clsx("min-h-0 flex-1 overflow-y-auto", isFetching && "opacity-70")}>
        {isLoading && <div className="space-y-3 p-3">{[0, 1, 2, 3].map(i => <Skeleton key={i} className="h-14 w-full" />)}</div>}
        {error ? <ErrorState error={error} onRetry={() => refetch()} /> : null}
        {data && !data.items.length && <EmptyState title={search ? "No leads match" : "No leads yet"} />}
        <ul>
          {data?.items.map(lead => {
            const ids = leadWaIds(lead);
            const hasChat = ids.some(id => chatIds.has(id));
            return (
              <li key={lead.business_id}>
                <button onClick={() => onSelect(lead)}
                  className={clsx("flex w-full items-center gap-3 border-b border-ink-50 px-3 py-3 text-left hover:bg-ink-50", selectedId === lead.business_id && "bg-success-50")}>
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-50 text-brand-600"><Building2 className="h-5 w-5" /></span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-medium text-ink-900">{lead.business_name}</span>
                      {hasChat && <Badge tone="green">Chat</Badge>}
                    </div>
                    <div className="truncate text-xs text-ink-500">
                      {lead.phone ? splitPhones(lead.phone).join(", ") : "No phone number"}{lead.city ? " · " + lead.city : ""}
                    </div>
                    {lead.phone && !ids.length && <div className="text-[11px] text-warning-600">No WhatsApp-capable number (landline?)</div>}
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
      {data && pages > 1 && (
        <div className="flex items-center justify-between border-t border-ink-100 px-3 py-2 text-xs text-ink-500">
          <Button size="sm" variant="ghost" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>Previous</Button>
          <span>Page {page} of {pages} · {data.total} leads</span>
          <Button size="sm" variant="ghost" disabled={page >= pages} onClick={() => setPage(p => p + 1)}>Next</Button>
        </div>
      )}
    </div>
  );
}

/** A lead without a chat yet: its numbers, consent status, and what may be done. */
function LeadPanel({ lead, onBack, showBack, onChatStarted }: { lead: Lead; onBack: () => void; showBack: boolean; onChatStarted: (key: string) => void }) {
  const ids = leadWaIds(lead);
  const [waId, setWaId] = useState(ids[0] ?? "");
  const consents = useConsents(ids);
  const record = consents.data?.records[waId];
  const [templateOpen, setTemplateOpen] = useState(false);
  const leadRef: LeadRef = { id: lead.business_id, name: lead.business_name };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex items-center gap-3 bg-[#075E54] px-3 py-2.5 text-white">
        {showBack && <button onClick={onBack} className="rounded-full p-1 hover:bg-white/10" aria-label="Back"><ArrowLeft className="h-5 w-5" /></button>}
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/15"><Building2 className="h-5 w-5" /></span>
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold">{lead.business_name}</div>
          <div className="truncate text-xs text-white/75">{[lead.category, lead.city].filter(Boolean).join(" · ")}</div>
        </div>
      </header>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto bg-[#efeae2] p-4 text-sm">
        {!ids.length ? (
          <div className="rounded-control bg-white p-4 shadow-card">
            <p className="font-medium text-ink-900">No WhatsApp number for this lead</p>
            <p className="mt-1 text-ink-600">{lead.phone ? `${lead.phone} looks like a landline or local number.` : "The lead has no phone number."} Add a mobile number on the Qualified Leads page.</p>
            {lead.find_contact_url && <a href={lead.find_contact_url} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex items-center gap-1 text-brand-600 hover:underline"><ExternalLink className="h-3.5 w-3.5" />Find contact</a>}
          </div>
        ) : (
          <>
            <div className="rounded-control bg-white p-4 shadow-card">
              <Field label="WhatsApp number">
                {id => (
                  <Select id={id} value={waId} onChange={e => setWaId(e.target.value)} disabled={ids.length < 2}>
                    {ids.map(n => <option key={n} value={n}>+{n}</option>)}
                  </Select>
                )}
              </Field>
              <div className="mt-3"><ConsentStatus record={record} loading={consents.isLoading} /></div>
            </div>

            {record?.status === "opted_out" ? (
              <Notice tone="red" title="Opted out">This person asked not to receive WhatsApp messages. Nothing can be sent until they write to you or opt in again.</Notice>
            ) : record?.status === "opted_in" ? (
              <div className="rounded-control bg-white p-4 shadow-card">
                <p className="text-ink-700">No chat yet. WhatsApp only allows an approved <strong>template</strong> as the first message from a business.</p>
                <Button className="mt-3" variant="success" icon={<FileText className="h-4 w-4" />} onClick={() => setTemplateOpen(true)}>Start chat with a template</Button>
              </div>
            ) : (
              <>
                <Notice tone="amber" title="No opt-in recorded">
                  WhatsApp's Business Messaging Policy only allows messages to people who agreed to receive them. Leads found by this
                  tool have <strong>not</strong> agreed. Record an opt-in only if this business really gave you permission.
                </Notice>
                <ConsentForm waId={waId} />
              </>
            )}

            <div className="rounded-control bg-white p-4 text-ink-600 shadow-card">
              <p>Or contact them yourself, from your own WhatsApp:</p>
              <a href={waMeLink("+" + waId, "")} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex items-center gap-1 font-medium text-success-700 hover:underline">
                <ExternalLink className="h-3.5 w-3.5" />Open in my WhatsApp
              </a>
            </div>
          </>
        )}
      </div>
      <TemplateDialog open={templateOpen} onClose={() => setTemplateOpen(false)} presetTo={waId} lead={leadRef}
        onSent={key => { setTemplateOpen(false); onChatStarted(key); }} />
    </div>
  );
}

function Notice({ tone, title, children }: { tone: "amber" | "red" | "green"; title: string; children: ReactNode }) {
  return (
    <div className={clsx("rounded-control border p-3", tone === "amber" && "border-warning-200 bg-warning-50 text-warning-900",
      tone === "red" && "border-danger-200 bg-danger-50 text-danger-900", tone === "green" && "border-success-200 bg-success-50 text-success-900")}>
      <p className="font-medium">{title}</p>
      <p className="mt-1 text-xs leading-relaxed">{children}</p>
    </div>
  );
}

function ConsentStatus({ record, loading }: { record?: ConsentRecord; loading?: boolean }) {
  if (loading) return <Skeleton className="h-5 w-40" />;
  if (!record) return <span className="inline-flex items-center gap-1.5 text-xs text-ink-500"><ShieldQuestion className="h-4 w-4" />No opt-in recorded</span>;
  const when = dayFmt.format(new Date(record.at));
  return (
    <div className="text-xs text-ink-600">
      <span className={clsx("inline-flex items-center gap-1.5 font-medium", record.status === "opted_in" ? "text-success-700" : "text-danger-700")}>
        {record.status === "opted_in" ? <ShieldCheck className="h-4 w-4" /> : <Ban className="h-4 w-4" />}
        {record.status === "opted_in" ? "Opted in" : "Opted out"} · {when}
      </span>
      <div className="mt-0.5">{record.method}{record.note ? ` — ${record.note}` : ""}</div>
      <div className="text-ink-400">Recorded by {record.by === "customer" ? "the customer (WhatsApp message)" : record.by}</div>
    </div>
  );
}

/** Records how and when a person agreed to receive WhatsApp messages. */
function ConsentForm({ waId, onDone }: { waId: string; onDone?: () => void }) {
  const consents = useConsents([waId]);
  const save = useRecordConsent();
  const methods = consents.data?.methods ?? [];
  const [method, setMethod] = useState("");
  const [note, setNote] = useState("");
  const [confirm, setConfirm] = useState(false);
  const valid = method && (method !== "Other" || note.trim()) && confirm;

  return (
    <div className="space-y-3 rounded-control bg-white p-4 shadow-card">
      <p className="font-medium text-ink-900">Record opt-in for +{waId}</p>
      <Field label="How did they agree?">
        {id => (
          <Select id={id} value={method} onChange={e => setMethod(e.target.value)}>
            <option value="">Choose…</option>
            {methods.map(m => <option key={m} value={m}>{m}</option>)}
          </Select>
        )}
      </Field>
      <Field label="Note" hint="When and where, e.g. “Agreed on a call with Ravi, 16 Dec”.">
        {id => <Input id={id} value={note} maxLength={500} onChange={e => setNote(e.target.value)} />}
      </Field>
      <label className="flex items-start gap-2 text-sm text-ink-700">
        <input type="checkbox" checked={confirm} onChange={e => setConfirm(e.target.checked)} className="mt-0.5 h-4 w-4 rounded border-ink-300" />
        <span>I confirm this person agreed to receive WhatsApp messages from my business. This is saved with my email.</span>
      </label>
      <Button variant="success" disabled={!valid} loading={save.isPending}
        onClick={() => save.mutate({ waId, status: "opted_in", method, note, confirm: true }, { onSuccess: () => onDone?.(), onError: showError })}>
        Save opt-in
      </Button>
    </div>
  );
}

function Avatar({ name }: { name: string }) {
  return (
    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-success-100 text-sm font-semibold text-success-700">
      {(name.replace(/^\+/, "").charAt(0) || "?").toUpperCase()}
    </span>
  );
}

/* ------------------------------ chat ------------------------------ */

function ChatThread({ convKey, onBack, showBack }: { convKey: string; onBack: () => void; showBack: boolean }) {
  const { data, isLoading, error, refetch } = useThread(convKey);
  const send = useSend();
  const conversation = data?.conversation;
  const consents = useConsents(conversation?.waId ? [conversation.waId] : []);
  const consent = conversation?.waId ? consents.data?.records[conversation.waId] : undefined;
  const recordConsent = useRecordConsent();
  const [text, setText] = useState("");
  const [templateOpen, setTemplateOpen] = useState(false);
  const [consentOpen, setConsentOpen] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const count = data?.messages.length ?? 0;

  useEffect(() => { bottomRef.current?.scrollIntoView({ block: "end" }); }, [count]);

  const optedOut = consent?.status === "opted_out";
  const wroteAfterOptOut = Boolean(optedOut && conversation && conversation.lastInboundAt > consent!.at);
  const canReply = Boolean(conversation?.windowOpen && conversation.waId && (!optedOut || wroteAfterOptOut));

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    const body = text.trim();
    if (!body || send.isPending) return;
    send.mutate({ to: convKey, text: body }, {
      onSuccess: () => setText(""),
      onError: err => { showError(err); if (err instanceof ApiError && ["WINDOW_CLOSED", "OPTED_OUT"].includes(err.code)) void refetch(); },
    });
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submit(); }
  };
  const markOptOut = () => {
    if (!conversation?.waId || !window.confirm("Record that this person does not want WhatsApp messages? Templates will be blocked.")) return;
    recordConsent.mutate({ waId: conversation.waId, status: "opted_out", method: "Customer asked to stop (recorded by a user)" }, { onError: showError });
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex items-center gap-3 bg-[#075E54] px-3 py-2.5 text-white">
        {showBack && (
          <button onClick={onBack} className="rounded-full p-1 hover:bg-white/10" aria-label="Back to chats"><ArrowLeft className="h-5 w-5" /></button>
        )}
        <Avatar name={conversation ? displayName(conversation) : "?"} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold">{conversation ? displayName(conversation) : "Loading…"}</div>
          <div className="truncate text-xs text-white/75">
            {conversation?.waId ? "+" + conversation.waId : ""}
            {conversation?.leadName && conversation.name ? ` · ${conversation.name}` : ""}
            {conversation && (conversation.windowOpen ? ` · can reply for ${hoursLeft(conversation.windowEndsAt)}` : " · template only")}
          </div>
        </div>
        {conversation?.waId && (
          <span className={clsx("hidden shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] sm:inline-flex",
            consent?.status === "opted_in" ? "bg-white/20" : optedOut ? "bg-danger-500/80" : "bg-white/10 text-white/80")}>
            {consent?.status === "opted_in" ? <><ShieldCheck className="h-3.5 w-3.5" />Opted in</>
              : optedOut ? <><Ban className="h-3.5 w-3.5" />Opted out</> : <><ShieldQuestion className="h-3.5 w-3.5" />No opt-in</>}
          </span>
        )}
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto bg-[#efeae2] px-3 py-4">
        {isLoading && <div className="space-y-3">{[0, 1, 2].map(i => <Skeleton key={i} className={clsx("h-10", i % 2 ? "ml-auto w-1/2" : "w-2/3")} />)}</div>}
        {error ? <ErrorState error={error} onRetry={() => refetch()} /> : null}
        {data && <MessageList messages={data.messages} />}
        <div ref={bottomRef} />
      </div>

      {conversation && !canReply ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-ink-200 bg-white px-3 py-3 text-xs text-ink-600">
          <span>
            {!conversation.waId
              ? "This customer uses a WhatsApp username; replying to them is not supported yet."
              : optedOut
                ? "This person opted out. You can reply only after they write to you again."
                : "More than 24 hours since their last message: WhatsApp only allows an approved template now."}
          </span>
          {conversation.waId && !optedOut && (
            consent?.status === "opted_in" || conversation.consentAt
              ? <Button size="sm" variant="success" icon={<FileText className="h-4 w-4" />} onClick={() => setTemplateOpen(true)}>Send template</Button>
              : <Button size="sm" variant="secondary" icon={<ShieldCheck className="h-4 w-4" />} onClick={() => setConsentOpen(true)}>Record opt-in</Button>
          )}
        </div>
      ) : (
        <form onSubmit={submit} className="flex items-end gap-2 border-t border-ink-200 bg-[#f0f2f5] px-3 py-2.5">
          <textarea
            value={text}
            onChange={e => setText(e.target.value)}
            onKeyDown={onKey}
            rows={1}
            maxLength={4096}
            placeholder={conversation ? "Type a message" : "Loading…"}
            disabled={!conversation}
            aria-label="Message"
            className="max-h-32 min-h-10 flex-1 resize-none rounded-control border-0 bg-white px-3 py-2.5 text-sm shadow-card focus:outline-none focus:ring-2 focus:ring-success-500"
          />
          <button
            type="submit"
            disabled={!text.trim() || send.isPending || !conversation}
            aria-label="Send"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-success-600 text-white hover:bg-success-700 disabled:opacity-50"
          >
            {send.isPending ? <Clock className="h-4 w-4 animate-pulse" /> : <SendHorizonal className="h-4 w-4" />}
          </button>
        </form>
      )}
      {conversation?.waId && !optedOut && (
        <div className="flex justify-end gap-3 bg-[#f0f2f5] px-3 pb-2 text-[11px] text-ink-500">
          {consent?.status !== "opted_in" && <button className="hover:text-ink-800 hover:underline" onClick={() => setConsentOpen(true)}>Record opt-in</button>}
          <button className="hover:text-danger-700 hover:underline" onClick={markOptOut}>Customer asked to stop</button>
        </div>
      )}
      {conversation && (
        <TemplateDialog open={templateOpen} onClose={() => setTemplateOpen(false)} conversation={conversation} onSent={() => setTemplateOpen(false)} />
      )}
      {conversation?.waId && (
        <Dialog open={consentOpen} onClose={() => setConsentOpen(false)} title="Record WhatsApp opt-in">
          <ConsentForm waId={conversation.waId} onDone={() => setConsentOpen(false)} />
        </Dialog>
      )}
    </div>
  );
}

function MessageList({ messages }: { messages: WaMessage[] }) {
  if (!messages.length) return <p className="py-10 text-center text-xs text-ink-500">No messages yet.</p>;
  let lastDay = "";
  return (
    <ol className="space-y-1.5">
      {messages.map(m => {
        const day = dayKey(m.timestamp);
        const showDay = day !== lastDay;
        lastDay = day;
        const out = m.direction === "out";
        return (
          <li key={m.id}>
            {showDay && (
              <div className="my-3 flex justify-center">
                <span className="rounded-md bg-white/90 px-2.5 py-1 text-[11px] font-medium text-ink-600 shadow-card">{day}</span>
              </div>
            )}
            <div className={clsx("flex", out ? "justify-end" : "justify-start")}>
              <div className={clsx("max-w-[80%] rounded-control px-2.5 py-1.5 text-sm shadow-card", out ? "rounded-tr-none bg-[#d9fdd3]" : "rounded-tl-none bg-white")}>
                {m.type === "template" && <div className="mb-0.5 text-[10px] font-medium uppercase tracking-wide text-success-700">Template</div>}
                <p className="whitespace-pre-wrap break-words text-ink-900">{m.text}</p>
                <div className="mt-0.5 flex items-center justify-end gap-1 text-[11px] text-ink-500">
                  <time dateTime={new Date(m.timestamp).toISOString()}>{timeFmt.format(new Date(m.timestamp))}</time>
                  {out && <Ticks status={m.status} />}
                </div>
                {out && m.status === "failed" && <p className="mt-1 text-[11px] text-danger-600">{m.error || "Not delivered"}</p>}
              </div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function Ticks({ status }: { status?: WaStatus }) {
  switch (status) {
    case "sent": return <Check className="h-3.5 w-3.5" aria-label="Sent" />;
    case "delivered": return <CheckCheck className="h-3.5 w-3.5" aria-label="Delivered" />;
    case "read": case "played": return <CheckCheck className="h-3.5 w-3.5 text-info-500" aria-label="Read" />;
    case "failed": return <AlertCircle className="h-3.5 w-3.5 text-danger-600" aria-label="Failed" />;
    default: return <Clock className="h-3 w-3" aria-label="Sending" />;
  }
}

/* ------------------------------ templates ------------------------------ */

/**
 * Sends an approved template: to an existing conversation (24-hour window closed),
 * to a lead (presetTo), or to a number typed in. The number must have a recorded
 * opt-in; if it has none, the opt-in form is shown first.
 */
function TemplateDialog({ open, onClose, onSent, conversation, presetTo, lead }: {
  open: boolean; onClose: () => void; onSent: (key: string) => void; conversation?: WaConversation; presetTo?: string; lead?: LeadRef;
}) {
  const templates = useTemplates(open);
  const send = useSend();
  const [number, setNumber] = useState("");
  const [choice, setChoice] = useState("");
  const [params, setParams] = useState<string[]>([]);

  const to = conversation ? conversation.key : presetTo || number.replace(/\D/g, "");
  const waId = conversation ? conversation.waId : to;
  const typedNumber = !conversation && !presetTo;
  const debouncedWaId = useDebounced(/^\d{8,15}$/.test(waId) ? waId : "", 400);
  const consents = useConsents(open && debouncedWaId ? [debouncedWaId] : []);
  const consent = consents.data?.records[debouncedWaId];
  const allowed = consent?.status === "opted_in" || Boolean(conversation?.consentAt && consent?.status !== "opted_out");

  const list = templates.data ?? [];
  const template: WaTemplate | undefined = list.find(t => t.name + "|" + t.language === choice);
  const preview = template ? template.body.replace(/\{\{\s*(\d+)\s*\}\}/g, (_, n) => params[Number(n) - 1] || `{{${n}}}`) : "";

  useEffect(() => { setParams(template ? Array(template.params).fill("") : []); }, [choice]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!open) { setNumber(""); setChoice(""); } }, [open]);

  const valid = Boolean(template) && params.every(p => p.trim()) && allowed && /^\d{8,15}$/.test(waId);

  const submit = () => {
    if (!template || !valid) return;
    send.mutate(
      { to, template: { name: template.name, language: template.language, params }, lead },
      { onSuccess: r => onSent(r.conversation), onError: showError },
    );
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={conversation ? "Send a template" : lead ? `Start chat with ${lead.name}` : "New WhatsApp chat"}
      footer={<>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="success" onClick={submit} loading={send.isPending} disabled={!valid}>Send</Button>
      </>}
    >
      <div className="space-y-4">
        {typedNumber && (
          <Field label="WhatsApp number" hint="With country code, e.g. 919847012345 for India.">
            {id => <Input id={id} value={number} onChange={e => setNumber(e.target.value)} inputMode="tel" placeholder="919847012345" />}
          </Field>
        )}
        {debouncedWaId && consents.isLoading && <Skeleton className="h-5 w-48" />}
        {debouncedWaId && consents.data && (consent?.status === "opted_out"
          ? <Notice tone="red" title="Opted out">This person asked not to receive WhatsApp messages. Templates cannot be sent.</Notice>
          : !allowed
            ? <ConsentForm waId={debouncedWaId} />
            : <ConsentStatus record={consent} />)}
        {allowed && (
          <>
            <Field label="Approved template" hint="Templates are created and approved in Meta's WhatsApp Manager.">
              {id => (
                <Select id={id} value={choice} onChange={e => setChoice(e.target.value)} disabled={templates.isLoading}>
                  <option value="">{templates.isLoading ? "Loading…" : list.length ? "Choose a template" : "No approved templates"}</option>
                  {list.map(t => <option key={t.name + "|" + t.language} value={t.name + "|" + t.language}>{t.name} ({t.language}, {t.category.toLowerCase()})</option>)}
                </Select>
              )}
            </Field>
            {templates.error ? <p className="text-sm text-danger-600">{templates.error instanceof Error ? templates.error.message : "Could not load templates."}</p> : null}
            {params.map((p, i) => (
              <Field key={i} label={`Value {{${i + 1}}}`}>
                {id => <Input id={id} value={p} onChange={e => setParams(ps => ps.map((x, j) => (j === i ? e.target.value : x)))} />}
              </Field>
            ))}
            {template && <div className="whitespace-pre-wrap rounded-control bg-[#d9fdd3] p-3 text-sm text-ink-800">{preview}</div>}
          </>
        )}
      </div>
    </Dialog>
  );
}
