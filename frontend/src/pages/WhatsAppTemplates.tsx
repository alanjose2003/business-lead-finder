import { useMemo, useState } from "react";
import { toast } from "sonner";
import clsx from "clsx";
import { FilePlus2, Pencil, Search, Trash2 } from "lucide-react";
import { Badge, Button, Card, Dialog, EmptyState, ErrorState, Field, Input, PageHeader, Select, Skeleton, fieldClass, showError } from "../components/ui";
import { NewTemplateDialog } from "../components/whatsapp/Chat";
import {
  fillVariables, LOCAL_TEMPLATE_CATEGORIES, myName, TEMPLATE_VARIABLES, useDeleteLocalTemplate, useLocalTemplates, useSaveLocalTemplate, useTemplateStatuses,
  type LocalTemplate, type LocalTemplateInput,
} from "../lib/whatsapp";

const SAMPLE_LEAD = { business_name: "Kochi Tailors", category: "Tailor", subcategory: "Tailoring", city: "Kochi", state: "Kerala", phone: "+91 98470 12345" };
const STATUS_TONE: Record<string, "green" | "amber" | "red" | "slate"> = { APPROVED: "green", PENDING: "amber", IN_APPEAL: "amber", REJECTED: "red", PAUSED: "red", DISABLED: "red" };
const EMPTY: LocalTemplateInput = { name: "", category: "Custom", content: "", description: "" };

export default function WhatsAppTemplatesPage() {
  const drafts = useLocalTemplates();
  const save = useSaveLocalTemplate();
  const remove = useDeleteLocalTemplate();
  const meta = useTemplateStatuses(true);
  const [q, setQ] = useState("");
  const [category, setCategory] = useState("");
  const [editing, setEditing] = useState<LocalTemplateInput | null>(null);
  const [metaOpen, setMetaOpen] = useState(false);

  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (drafts.data ?? []).filter(t => (!category || t.category === category) && (!s || (t.name + " " + t.content + " " + t.description).toLowerCase().includes(s)));
  }, [drafts.data, q, category]);

  const submit = () => editing && save.mutate(editing, {
    onSuccess: () => { toast.success("Template saved."); setEditing(null); },
    onError: showError,
  });
  const del = (t: LocalTemplate) => {
    if (!window.confirm(`Delete "${t.name}"?`)) return;
    remove.mutate(t.id, { onSuccess: () => toast.success("Template deleted."), onError: showError });
  };
  const insertVariable = (v: string) => setEditing(e => e && { ...e, content: e.content + `{{${v}}}` });

  return (
    <div>
      <PageHeader title="WhatsApp Templates"
        actions={<Button variant="primary" icon={<FilePlus2 className="h-4 w-4" />} onClick={() => setEditing({ ...EMPTY })}>New message template</Button>} />

      <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
        <Card title="Saved messages (local drafts)" compact>
          <p className="mb-3 text-xs text-ink-500">Free-text messages for chats you can reply to (within 24 hours of the customer's last message). They need no Meta approval and are not Meta templates.</p>
          <div className="mb-3 flex flex-wrap gap-2">
            <div className="relative min-w-48 flex-1"><Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-ink-400" />
              <Input value={q} onChange={e => setQ(e.target.value)} placeholder="Search templates" className="pl-9" aria-label="Search templates" /></div>
            <Select value={category} onChange={e => setCategory(e.target.value)} aria-label="Category" className="w-52">
              <option value="">All categories</option>
              {LOCAL_TEMPLATE_CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
            </Select>
          </div>
          {drafts.isLoading ? <Skeleton className="h-32 w-full" /> : drafts.isError ? <ErrorState error={drafts.error} onRetry={() => drafts.refetch()} />
            : !list.length ? <EmptyState title={drafts.data?.length ? "No templates match" : "No saved messages yet"} message={drafts.data?.length ? undefined : "Create one, for example a business introduction with {{business_name}}."} />
              : <ul className="divide-y divide-ink-100">{list.map(t => (
                <li key={t.id} className="py-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2"><span className="text-sm font-medium text-ink-900">{t.name}</span><Badge tone="slate">{t.category}</Badge><Badge tone="amber">Local draft</Badge></div>
                      {t.description && <div className="text-xs text-ink-500">{t.description}</div>}
                      <div className="mt-1 whitespace-pre-wrap rounded-control bg-[#d9fdd3] p-2 text-xs text-ink-800">{fillVariables(t.content, SAMPLE_LEAD, myName() || "You")}</div>
                      <div className="mt-1 text-[11px] text-ink-400">Updated {t.updated}</div>
                    </div>
                    <div className="flex shrink-0 gap-1">
                      <Button size="sm" variant="ghost" aria-label={`Edit ${t.name}`} icon={<Pencil className="h-4 w-4" />} onClick={() => setEditing({ id: t.id, name: t.name, category: t.category, content: t.content, description: t.description })} />
                      <Button size="sm" variant="ghost" aria-label={`Delete ${t.name}`} icon={<Trash2 className="h-4 w-4" />} onClick={() => del(t)} />
                    </div>
                  </div>
                </li>
              ))}</ul>}
        </Card>

        <Card title="Meta templates" compact action={<Button size="sm" onClick={() => setMetaOpen(true)}>Create</Button>}>
          <p className="mb-3 text-xs text-ink-500">Needed to start a chat, or to write after the 24 hours. Meta reviews each one first.</p>
          {meta.isLoading ? <Skeleton className="h-20 w-full" /> : meta.isError
            ? <p className="text-xs text-danger-600">{meta.error instanceof Error ? meta.error.message : "Could not load Meta templates."}</p>
            : !(meta.data ?? []).length ? <p className="text-sm text-ink-500">None yet.</p>
              : <ul className="divide-y divide-ink-100">{(meta.data ?? []).map(t => (
                <li key={t.name + t.language} className="flex items-center justify-between gap-2 py-2 text-sm">
                  <span className="min-w-0 truncate">{t.name} <span className="text-xs text-ink-400">{t.language}{t.reason && t.reason !== "NONE" ? " · " + t.reason.toLowerCase().replace(/_/g, " ") : ""}</span></span>
                  <Badge tone={STATUS_TONE[t.status] ?? "slate"}>{t.status === "PENDING" ? "Pending approval" : t.status.toLowerCase().replace(/_/g, " ")}</Badge>
                </li>
              ))}</ul>}
        </Card>
      </div>

      <Dialog open={editing !== null} onClose={() => setEditing(null)} title={editing?.id ? "Edit template" : "New message template"} size="lg"
        footer={<><Button onClick={() => setEditing(null)}>Cancel</Button><Button variant="primary" loading={save.isPending} disabled={!editing?.name.trim() || !editing?.content.trim()} onClick={submit}>Save template</Button></>}>
        {editing && (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Template name">{id => <Input id={id} value={editing.name} maxLength={100} onChange={e => setEditing({ ...editing, name: e.target.value })} />}</Field>
              <Field label="Category">{id => <Select id={id} value={editing.category} onChange={e => setEditing({ ...editing, category: e.target.value })}>{LOCAL_TEMPLATE_CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}</Select>}</Field>
            </div>
            <Field label="Description (optional)">{id => <Input id={id} value={editing.description} maxLength={300} onChange={e => setEditing({ ...editing, description: e.target.value })} />}</Field>
            <Field label="Message" hint="Placeholders are filled from the lead when you use the template; missing details are left out.">
              {id => <textarea id={id} rows={6} maxLength={4096} value={editing.content} onChange={e => setEditing({ ...editing, content: e.target.value })} className={clsx(fieldClass, "py-2")} />}
            </Field>
            <div className="flex flex-wrap gap-1.5">{TEMPLATE_VARIABLES.map(v => (
              <button key={v} type="button" onClick={() => insertVariable(v)} className="rounded-full bg-ink-100 px-2.5 py-1 text-xs text-ink-700 hover:bg-ink-200">{`{{${v}}}`}</button>
            ))}</div>
            <div><div className="mb-1 text-xs font-medium uppercase tracking-wide text-ink-500">Preview (sample lead)</div>
              <div className="whitespace-pre-wrap rounded-control bg-[#d9fdd3] p-3 text-sm text-ink-800">{fillVariables(editing.content, SAMPLE_LEAD, myName() || "You") || "…"}</div></div>
          </div>
        )}
      </Dialog>
      <NewTemplateDialog open={metaOpen} onClose={() => setMetaOpen(false)} />
    </div>
  );
}
