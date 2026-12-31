import { useState, type FormEvent } from "react";
import { Building2, FileText, Mail, MapPin, Phone, Tag, User } from "lucide-react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import clsx from "clsx";
import { api } from "../lib/api";
import { useLock } from "../lib/hooks";
import { useSavedCompany, when, type CompanyRow } from "../lib/parent";
import { Button, Dialog, showError } from "./ui";
import { IconField, goldButton } from "./CompanyFields";
import LogoField, { LogoDownload } from "./LogoField";
import CompanyLogo from "./CompanyLogo";

const EDITABLE = [
  ["company_name", "Company Name", Building2, { required: true, minLength: 2, maxLength: 80 }],
  ["display_name", "Display Name", Tag, { maxLength: 80 }],
  ["phone", "Phone Number", Phone, { type: "tel", required: true, maxLength: 20, pattern: "\\+?[0-9 \\(\\)\\-]{6,20}" }],
  ["address", "Address", MapPin, { required: true, maxLength: 250 }],
  ["notes", "Notes", FileText, { wide: true, maxLength: 500 }],
  ["admin_name", "Administrator Name", User, { maxLength: 80 }],
  ["admin_email", "Email", Mail, { type: "email", maxLength: 120 }],
] as const;
type Key = (typeof EDITABLE)[number][0] | "logo_url";
const valuesOf = (c: CompanyRow) => ({ ...Object.fromEntries(EDITABLE.map(([k]) => [k, c[k] ?? ""])), logo_url: c.logo_url ?? "" }) as Record<Key, string>;

/** Everything about one company, with edit and activate/deactivate. */
export default function CompanyInfo({ company: c, onClose }: { company: CompanyRow; onClose: () => void }) {
  const saved = useSavedCompany();
  const [draft, setDraft] = useState<Record<Key, string> | null>(null); // null = only reading
  const [confirming, setConfirming] = useState(false);
  const active = c.status === "ACTIVE";

  const save = useMutation({
    // The administrator's email and name are only sent when they changed, so a new email never takes over the old name.
    mutationFn: () => api<Partial<CompanyRow>>("updateCompany", { ...draft, company_id: c.company_id, admin_email: draft?.admin_email === c.admin_email ? undefined : draft?.admin_email, admin_name: draft?.admin_name === c.admin_name ? undefined : draft?.admin_name }),
    onSuccess: row => { saved(row); toast.success("Company saved."); setDraft(null); },
    onError: showError,
  });
  const status = useMutation({
    mutationFn: () => api<Partial<CompanyRow>>("updateCompanyStatus", { company_id: c.company_id, status: active ? "INACTIVE" : "ACTIVE" }),
    onSuccess: row => { saved(row); toast.success(active ? "Company deactivated." : "Company activated."); setConfirming(false); },
    onError: showError,
  });
  const once = useLock();
  const submit = (e: FormEvent) => { e.preventDefault(); if (draft) once(done => save.mutate(undefined, { onSettled: done })); };

  const state = active ? "Active" : c.status === "INACTIVE" ? "Inactive" : "Setting up";
  const pill = (
    <span className={clsx("inline-flex items-center gap-2 rounded-full border px-3 py-0.5 text-xs font-semibold",
      active ? "border-emerald-400/40 bg-emerald-400/10 text-emerald-200" : "border-amber-300/40 bg-amber-300/10 text-amber-200")}>
      <span aria-hidden className={clsx("h-1.5 w-1.5 rounded-full", active ? "bg-emerald-400 shadow-[0_0_8px_rgb(52_211_153/0.9)]" : "bg-amber-300")} />
      {state}
    </span>
  );
  const tile = (Icon: typeof User, label: string, value: string, { sub, wide, href }: { sub?: string; wide?: boolean; href?: string } = {}) => (
    <div className={clsx("flex items-start gap-3 rounded-2xl border border-white/10 bg-white/[0.04] p-3 transition-colors hover:border-gold-400/40", wide && "sm:col-span-2")}>
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-gold-400/25 to-gold-400/5 text-gold-200 ring-1 ring-inset ring-gold-400/30"><Icon aria-hidden className="h-4 w-4" /></span>
      <div className="min-w-0">
        <dt className="text-[11.5px] font-semibold text-gold-200/60">{label}</dt>
        <dd className={clsx("mt-0.5 break-words text-sm", value ? "font-medium text-white" : "italic text-white/40")}>
          {value && href ? <a href={href} className="hover:text-gold-200">{value}</a> : value || "Not Added Yet"}
        </dd>
        {sub && <dd className="break-all text-xs text-white/55">{sub}</dd>}
      </div>
    </div>
  );

  const footer = confirming ? (
    <>
      <p className="mr-auto self-center text-sm text-white/80">
        {active ? "People in this company will not be able to sign in to it. Its data is kept." : "People in this company will be able to sign in again."}
      </p>
      <Button onClick={() => setConfirming(false)}>Cancel</Button>
      <Button variant={active ? "danger" : "primary"} loading={status.isPending} onClick={() => once(done => status.mutate(undefined, { onSettled: done }))}>{active ? "Yes, deactivate" : "Yes, activate"}</Button>
    </>
  ) : (
    <>
      {draft ? (
        <>
          <Button key="save" type="submit" form="company-info" loading={save.isPending} className={goldButton}>Save</Button>
          <Button key="cancel" onClick={() => setDraft(null)}>Cancel</Button>
        </>
      ) : <Button key="edit" className={goldButton} onClick={() => setDraft(valuesOf(c))}>Edit</Button>}
      {c.status !== "PROVISIONING" && !c.is_parent && <Button variant={active ? "danger-outline" : "secondary"} className={active ? "!border-danger-300/60 !bg-transparent !text-danger-200 hover:!bg-danger-600/25" : undefined} onClick={() => setConfirming(true)}>{active ? "Deactivate" : "Activate"}</Button>}
    </>
  );

  return (
    <Dialog open onClose={onClose} title="Company Profile" premium footer={footer}>
      {draft ? (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-3">
            <span className="truncate text-base font-semibold text-white">{c.display_name}</span>
            {pill}
          </div>
          <form id="company-info" onSubmit={submit} className="space-y-2.5">
              <LogoField value={draft.logo_url} name={draft.display_name} onChange={logo_url => setDraft(old => old && { ...old, logo_url })} />
              <div className="grid gap-x-3 gap-y-2 sm:grid-cols-2">
                {EDITABLE.map(([key, label, icon, props]) => (
                  <IconField key={key} icon={icon} label={label} {...props} value={draft[key]} onChange={e => setDraft({ ...draft, [key]: e.target.value })} />
                ))}
              </div>
            </form>
        </div>
      ) : (
        <>
          <div className="relative flex items-center gap-4 overflow-hidden rounded-2xl border border-gold-400/25 bg-gradient-to-br from-white/[0.07] to-transparent p-4">
            <div aria-hidden className="pointer-events-none absolute -right-10 -top-16 h-44 w-44 rounded-full bg-[radial-gradient(closest-side,rgb(216_189_130/0.25),transparent)]" />
            <div className="relative h-20 w-20 shrink-0 rounded-2xl bg-gradient-to-br from-gold-200 via-gold-400 to-gold-500/30 p-[1.5px] shadow-[0_10px_24px_-10px_rgb(216_189_130/0.6)]">
              <CompanyLogo logo={c.logo_url} name={c.display_name} className="h-full w-full rounded-[15px] text-3xl" />
            </div>
            <div className="relative min-w-0 flex-1">
              <div className="truncate text-xl font-semibold tracking-tight text-white" title={c.display_name}>{c.display_name}</div>
              <div className="mt-1.5 flex flex-wrap items-center gap-2">
                {pill}
                {c.is_parent && <span className="rounded-full border border-gold-400/40 bg-gold-400/10 px-3 py-0.5 text-xs font-semibold text-gold-200">Parent Company</span>}
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-2 text-[11px] text-white/45">
                <span>{c.company_id}{c.created_at ? ` · added ${when(c.created_at)}` : ""}</span>
                {c.logo_url && <LogoDownload logo={c.logo_url} name={c.display_name} plain />}
              </div>
            </div>
          </div>

          <dl className="mt-3 grid gap-2 sm:grid-cols-2">
            {tile(User, "Administrator", c.admin_name || c.admin_email, { sub: c.admin_name ? c.admin_email : undefined, wide: true })}
            {tile(Phone, "Phone", c.phone ?? "", { href: c.phone ? `tel:${c.phone.replace(/[^+0-9]/g, "")}` : undefined })}
            {tile(MapPin, "Address", c.address ?? "")}
            {c.company_name !== c.display_name && tile(Building2, "Registered Name", c.company_name, { wide: true })}
            {c.notes && tile(FileText, "Notes", c.notes, { wide: true })}
          </dl>
          {c.last_activity && <p className="mt-3 text-center text-[11px] text-white/40">Last activity {when(c.last_activity)}</p>}
        </>
      )}
    </Dialog>
  );
}
