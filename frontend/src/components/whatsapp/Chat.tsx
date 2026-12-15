import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import clsx from "clsx";
import { AlertCircle, ArrowLeft, Check, CheckCheck, Clock, FileText, MessageCirclePlus, MessageSquare, Search, SendHorizonal, Settings2 } from "lucide-react";
import { ApiError } from "../../lib/api";
import {
  useConversations, useSend, useTemplates, useThread, useWaSetup,
  type WaConversation, type WaMessage, type WaStatus, type WaTemplate,
} from "../../lib/whatsapp";
import { Button, Dialog, EmptyState, ErrorState, Field, Input, Select, Skeleton, showError } from "../ui";

/* ------------------------------ formatting ------------------------------ */

const TZ = "Asia/Kolkata";
const timeFmt = new Intl.DateTimeFormat("en-IN", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const dayFmt = new Intl.DateTimeFormat("en-IN", { timeZone: TZ, day: "numeric", month: "short", year: "numeric" });
const dayKey = (ms: number) => dayFmt.format(new Date(ms));

function shortTime(ms: number) {
  if (!ms) return "";
  return dayKey(ms) === dayKey(Date.now()) ? timeFmt.format(new Date(ms)) : dayFmt.format(new Date(ms));
}

function displayName(c: Pick<WaConversation, "name" | "waId" | "key">) {
  return c.name || (c.waId ? "+" + c.waId : "WhatsApp user");
}

function hoursLeft(endsAt: number) {
  const h = Math.max(0, Math.floor((endsAt - Date.now()) / 3_600_000));
  return h >= 1 ? `${h} h` : "less than 1 h";
}

/* ------------------------------ inbox ------------------------------ */

/**
 * The WhatsApp inbox: conversation list + chat. `compact` (the floating panel)
 * shows one of the two at a time; the full page shows both side by side on desktop.
 */
export function Inbox({ compact = false, initialKey = null }: { compact?: boolean; initialKey?: string | null }) {
  const setup = useWaSetup();
  const [selected, setSelected] = useState<string | null>(initialKey);
  const [newChat, setNewChat] = useState(false);

  if (setup.isLoading) return <div className="space-y-3 p-4">{[0, 1, 2].map(i => <Skeleton key={i} className="h-14 w-full" />)}</div>;
  if (setup.error) return <SetupError error={setup.error} onRetry={() => setup.refetch()} />;
  if (!setup.data?.configured) return <SetupNotice missing={setup.data?.missing ?? []} />;

  const list = (
    <ConversationList selected={selected} onSelect={setSelected} onNew={() => setNewChat(true)} />
  );
  const thread = selected
    ? <ChatThread key={selected} convKey={selected} onBack={() => setSelected(null)} showBack={compact} />
    : <EmptyState icon={<MessageSquare className="h-6 w-6" />} title="Select a conversation" message="Messages that people send to your WhatsApp Business number appear here." />;

  return (
    <>
      {compact ? (
        <div className="flex h-full min-h-0 flex-col">{selected ? thread : list}</div>
      ) : (
        <div className="grid h-full min-h-0 md:grid-cols-[320px_1fr]">
          <div className={clsx("min-h-0 border-slate-200 md:border-r", selected && "hidden md:flex md:flex-col")}>{list}</div>
          <div className={clsx("min-h-0", !selected && "hidden md:block")}>
            {selected ? <ChatThread key={selected} convKey={selected} onBack={() => setSelected(null)} showBack /> : thread}
          </div>
        </div>
      )}
      <TemplateDialog open={newChat} onClose={() => setNewChat(false)} onSent={key => { setNewChat(false); setSelected(key); }} />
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
    <div className="p-5 text-sm text-slate-600">
      <div className="mb-3 flex items-center gap-2 font-semibold text-slate-900"><Settings2 className="h-4 w-4" /> WhatsApp is not set up yet</div>
      <p>Add these environment variables in Netlify (Site configuration → Environment variables), then redeploy:</p>
      <ul className="mt-2 space-y-1">
        {missing.map(m => <li key={m}><code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">{m}</code></li>)}
      </ul>
      <p className="mt-3">Step-by-step guide: <code className="text-xs">documentation/whatsapp.md</code> in the project.</p>
    </div>
  );
}

/* ------------------------------ conversation list ------------------------------ */

function ConversationList({ selected, onSelect, onNew }: { selected: string | null; onSelect: (key: string) => void; onNew: () => void }) {
  const { data, isLoading, error, refetch } = useConversations();
  const [q, setQ] = useState("");
  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (data ?? []).filter(c => !s || displayName(c).toLowerCase().includes(s) || c.waId.includes(s.replace(/\D/g, "") || "\u0000"));
  }, [data, q]);

  return (
    <div className="flex h-full min-h-0 flex-col bg-white">
      <div className="flex items-center gap-2 border-b border-slate-100 p-3">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <Input value={q} onChange={e => setQ(e.target.value)} placeholder="Search chats" className="pl-9" aria-label="Search chats" />
        </div>
        <Button variant="ghost" onClick={onNew} aria-label="New chat with a template" title="New chat (approved template)" icon={<MessageCirclePlus className="h-5 w-5 text-emerald-600" />} />
      </div>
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
                className={clsx("flex w-full items-center gap-3 border-b border-slate-50 px-3 py-3 text-left hover:bg-slate-50", selected === c.key && "bg-emerald-50")}
              >
                <Avatar name={displayName(c)} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="truncate text-sm font-medium text-slate-900">{displayName(c)}</span>
                    <span className={clsx("shrink-0 text-xs", c.unread ? "font-semibold text-emerald-600" : "text-slate-400")}>{shortTime(c.lastMessageAt)}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs text-slate-500">{c.lastDirection === "out" ? "You: " : ""}{c.lastText}</span>
                    {c.unread > 0 && <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-emerald-500 px-1.5 text-[11px] font-semibold text-white">{c.unread}</span>}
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

function Avatar({ name }: { name: string }) {
  return (
    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-sm font-semibold text-emerald-700">
      {(name.replace(/^\+/, "").charAt(0) || "?").toUpperCase()}
    </span>
  );
}

/* ------------------------------ chat ------------------------------ */

function ChatThread({ convKey, onBack, showBack }: { convKey: string; onBack: () => void; showBack: boolean }) {
  const { data, isLoading, error, refetch } = useThread(convKey);
  const send = useSend();
  const [text, setText] = useState("");
  const [templateOpen, setTemplateOpen] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const count = data?.messages.length ?? 0;

  useEffect(() => { bottomRef.current?.scrollIntoView({ block: "end" }); }, [count]);

  const conversation = data?.conversation;
  const canReply = Boolean(conversation?.windowOpen && conversation.waId);

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    const body = text.trim();
    if (!body || send.isPending) return;
    send.mutate({ to: convKey, text: body }, {
      onSuccess: () => setText(""),
      onError: err => { showError(err); if (err instanceof ApiError && err.code === "WINDOW_CLOSED") void refetch(); },
    });
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submit(); }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex items-center gap-3 bg-[#075E54] px-3 py-2.5 text-white">
        {showBack && (
          <button onClick={onBack} className="rounded-full p-1 hover:bg-white/10" aria-label="Back to chats"><ArrowLeft className="h-5 w-5" /></button>
        )}
        <Avatar name={conversation ? displayName(conversation) : "?"} />
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold">{conversation ? displayName(conversation) : "Loading…"}</div>
          <div className="truncate text-xs text-white/75">
            {conversation?.waId ? "+" + conversation.waId : ""}
            {conversation && (conversation.windowOpen ? ` · can reply for ${hoursLeft(conversation.windowEndsAt)}` : " · template only")}
          </div>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto bg-[#efeae2] px-3 py-4">
        {isLoading && <div className="space-y-3">{[0, 1, 2].map(i => <Skeleton key={i} className={clsx("h-10", i % 2 ? "ml-auto w-1/2" : "w-2/3")} />)}</div>}
        {error ? <ErrorState error={error} onRetry={() => refetch()} /> : null}
        {data && <MessageList messages={data.messages} />}
        <div ref={bottomRef} />
      </div>

      {conversation && !canReply ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-white px-3 py-3 text-xs text-slate-600">
          <span>
            {conversation.waId
              ? "More than 24 hours since their last message: WhatsApp only allows an approved template now."
              : "This customer uses a WhatsApp username; replying to them is not supported yet."}
          </span>
          {conversation.waId && <Button size="sm" variant="success" icon={<FileText className="h-4 w-4" />} onClick={() => setTemplateOpen(true)}>Send template</Button>}
        </div>
      ) : (
        <form onSubmit={submit} className="flex items-end gap-2 border-t border-slate-200 bg-[#f0f2f5] px-3 py-2.5">
          <textarea
            value={text}
            onChange={e => setText(e.target.value)}
            onKeyDown={onKey}
            rows={1}
            maxLength={4096}
            placeholder={conversation ? "Type a message" : "Loading…"}
            disabled={!conversation}
            aria-label="Message"
            className="max-h-32 min-h-10 flex-1 resize-none rounded-lg border-0 bg-white px-3 py-2.5 text-sm shadow-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
          />
          <button
            type="submit"
            disabled={!text.trim() || send.isPending || !conversation}
            aria-label="Send"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            {send.isPending ? <Clock className="h-4 w-4 animate-pulse" /> : <SendHorizonal className="h-4 w-4" />}
          </button>
        </form>
      )}
      {conversation && (
        <TemplateDialog
          open={templateOpen}
          onClose={() => setTemplateOpen(false)}
          conversation={conversation}
          onSent={() => setTemplateOpen(false)}
        />
      )}
    </div>
  );
}

function MessageList({ messages }: { messages: WaMessage[] }) {
  if (!messages.length) return <p className="py-10 text-center text-xs text-slate-500">No messages yet.</p>;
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
                <span className="rounded-md bg-white/90 px-2.5 py-1 text-[11px] font-medium text-slate-600 shadow-sm">{day}</span>
              </div>
            )}
            <div className={clsx("flex", out ? "justify-end" : "justify-start")}>
              <div className={clsx("max-w-[80%] rounded-lg px-2.5 py-1.5 text-sm shadow-sm", out ? "rounded-tr-none bg-[#d9fdd3]" : "rounded-tl-none bg-white")}>
                {m.type === "template" && <div className="mb-0.5 text-[10px] font-medium uppercase tracking-wide text-emerald-700">Template</div>}
                <p className="whitespace-pre-wrap break-words text-slate-900">{m.text}</p>
                <div className="mt-0.5 flex items-center justify-end gap-1 text-[11px] text-slate-500">
                  <time dateTime={new Date(m.timestamp).toISOString()}>{timeFmt.format(new Date(m.timestamp))}</time>
                  {out && <Ticks status={m.status} />}
                </div>
                {out && m.status === "failed" && <p className="mt-1 text-[11px] text-red-600">{m.error || "Not delivered"}</p>}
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
    case "read": case "played": return <CheckCheck className="h-3.5 w-3.5 text-sky-500" aria-label="Read" />;
    case "failed": return <AlertCircle className="h-3.5 w-3.5 text-red-600" aria-label="Failed" />;
    default: return <Clock className="h-3 w-3" aria-label="Sending" />;
  }
}

/* ------------------------------ templates ------------------------------ */

/**
 * Sends an approved template: to an existing conversation (24-hour window closed)
 * or to a new number. A new chat needs the user's confirmation that the person
 * agreed to receive WhatsApp messages (WhatsApp Business Messaging Policy).
 */
function TemplateDialog({ open, onClose, onSent, conversation }: {
  open: boolean; onClose: () => void; onSent: (key: string) => void; conversation?: WaConversation;
}) {
  const templates = useTemplates(open);
  const send = useSend();
  const [number, setNumber] = useState("");
  const [choice, setChoice] = useState("");
  const [params, setParams] = useState<string[]>([]);
  const [consent, setConsent] = useState(false);

  const list = templates.data ?? [];
  const template: WaTemplate | undefined = list.find(t => t.name + "|" + t.language === choice);
  const needsConsent = !conversation?.consentAt;
  const preview = template ? template.body.replace(/\{\{\s*(\d+)\s*\}\}/g, (_, n) => params[Number(n) - 1] || `{{${n}}}`) : "";

  useEffect(() => { setParams(template ? Array(template.params).fill("") : []); }, [choice]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!open) { setNumber(""); setChoice(""); setConsent(false); } }, [open]);

  const to = conversation ? conversation.key : number.replace(/\D/g, "");
  const valid = Boolean(template) && params.every(p => p.trim()) && (!needsConsent || consent) && (conversation || /^\d{8,15}$/.test(to));

  const submit = () => {
    if (!template || !valid) return;
    send.mutate(
      { to, template: { name: template.name, language: template.language, params }, consent: needsConsent ? consent : undefined },
      { onSuccess: r => onSent(r.conversation), onError: showError },
    );
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={conversation ? "Send a template" : "New WhatsApp chat"}
      footer={<>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="success" onClick={submit} loading={send.isPending} disabled={!valid}>Send</Button>
      </>}
    >
      <div className="space-y-4">
        {!conversation && (
          <Field label="WhatsApp number" hint="With country code, e.g. 919847012345 for India.">
            {id => <Input id={id} value={number} onChange={e => setNumber(e.target.value)} inputMode="tel" placeholder="919847012345" />}
          </Field>
        )}
        <Field label="Approved template" hint="Templates are created and approved in Meta's WhatsApp Manager.">
          {id => (
            <Select id={id} value={choice} onChange={e => setChoice(e.target.value)} disabled={templates.isLoading}>
              <option value="">{templates.isLoading ? "Loading…" : list.length ? "Choose a template" : "No approved templates"}</option>
              {list.map(t => <option key={t.name + "|" + t.language} value={t.name + "|" + t.language}>{t.name} ({t.language}, {t.category.toLowerCase()})</option>)}
            </Select>
          )}
        </Field>
        {templates.error ? <p className="text-sm text-red-600">{templates.error instanceof Error ? templates.error.message : "Could not load templates."}</p> : null}
        {params.map((p, i) => (
          <Field key={i} label={`Value {{${i + 1}}}`}>
            {id => <Input id={id} value={p} onChange={e => setParams(ps => ps.map((x, j) => (j === i ? e.target.value : x)))} />}
          </Field>
        ))}
        {template && <div className="whitespace-pre-wrap rounded-lg bg-[#d9fdd3] p-3 text-sm text-slate-800">{preview}</div>}
        {needsConsent && (
          <label className="flex items-start gap-2 text-sm text-slate-700">
            <input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} className="mt-0.5 h-4 w-4 rounded border-slate-300" />
            <span>This person agreed to receive WhatsApp messages from my business. (WhatsApp does not allow messaging people who have not opted in, such as cold leads.)</span>
          </label>
        )}
      </div>
    </Dialog>
  );
}
