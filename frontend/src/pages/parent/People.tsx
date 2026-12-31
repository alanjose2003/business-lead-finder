import { useEffect, useRef, useState } from "react";
import { Building2, ChevronDown, Download, Search, ShieldCheck, UserRound, type LucideIcon } from "lucide-react";
import clsx from "clsx";
import { useParentPanel } from "../../components/ParentLayout";
import { cell } from "../../components/ExportButton";
import { Button, Card, Input, focusRing } from "../../components/ui";
import { downloadText } from "../../lib/format";
import { type CompanyRow, type PersonRow } from "../../lib/parent";

/** The administrators and users of every company. The filter narrows the lists and the file, not the two totals above them. */
export default function ParentPeople() {
  const { overview } = useParentPanel();
  const [companyId, setCompanyId] = useState("");
  const { companies, people } = overview;
  const names = new Map(companies.map(c => [c.company_id, c.display_name]));
  const rows = (people ?? [])
    .filter(p => !companyId || p.company_id === companyId)
    .map(p => ({ ...p, company: names.get(p.company_id) ?? p.company_id, name: p.full_name || p.email.split("@")[0] }))
    .sort((a, b) => a.company.localeCompare(b.company) || a.role.localeCompare(b.role) || a.name.localeCompare(b.name));
  // the totals ignore the filter; each person counts once, and an administrator anywhere is an admin
  const active = (people ?? []).filter(p => p.status === "ACTIVE");
  const admins = new Set(active.filter(p => p.role === "ADMIN").map(p => p.email));
  const users = new Set(active.filter(p => !admins.has(p.email)).map(p => p.email));

  const exportCsv = () => {
    const lines = ["Company,Name,Email,Role,Status,Last Login", ...rows.map(r =>
      [r.company, r.name, r.email, ROLE[r.role], STATUS[r.status], stamp(r.last_login)].map(v => cell("", v)).join(","))];
    const file = companyId ? (names.get(companyId) ?? "company").replace(/[^\p{L}\p{N}]+/gu, "-").toLowerCase() : "all-companies";
    // The BOM makes Excel read Malayalam and Hindi names correctly
    downloadText(`admins-and-users-${file}-${new Date().toLocaleDateString("en-CA")}.csv`, "﻿" + lines.join("\r\n"));
  };

  return (
    <div className="flex flex-col gap-3 lg:h-[calc(100dvh-7.6rem)]">
      <h1 className="sr-only">Admins &amp; Users</h1>
      {!people ? <Card><p className="text-sm">Publish the latest Apps Script to see admins and users.</p></Card> : (
        <>
          <div className="grid shrink-0 grid-cols-2 gap-3">
            <Count label="Admins" icon={ShieldCheck} value={admins.size} />
            <Count label="Users" icon={UserRound} value={users.size} />
          </div>
          {/* the card's overflow stays visible so the company list can drop over the tables */}
          <Card compact title="Admin And User List" className="flex min-h-64 flex-1 flex-col !overflow-visible [&>div]:min-h-0 [&>div]:flex-1 [&>div]:overflow-auto"
            action={
              <div className="flex flex-wrap items-center justify-end gap-2">
                <CompanyFilter companies={companies} value={companyId} onChange={setCompanyId} />
                <Button size="sm" icon={<Download className="h-4 w-4" />} disabled={!rows.length} onClick={exportCsv}>Export CSV</Button>
              </div>
            }>
            <div className="grid items-start gap-3 lg:grid-cols-2">
              <PeopleList title="Admins" rows={rows.filter(r => r.role === "ADMIN")} />
              <PeopleList title="Users" rows={rows.filter(r => r.role === "USER")} />
            </div>
          </Card>
        </>
      )}
    </div>
  );
}

type Row = PersonRow & { name: string; company: string };

function PeopleList({ title, rows }: { title: string; rows: Row[] }) {
  return (
    <section aria-label={title} className="min-w-0 rounded-card border border-white/10">
      <h3 className="sticky top-0 rounded-t-card border-b border-white/10 bg-forest-900 px-2.5 py-1.5 text-[13px] font-semibold text-gold-200">{title} ({rows.length})</h3>
      {!rows.length ? <p className="py-4 text-center text-sm text-ink-500">No {title.toLowerCase()} in this company yet.</p> : (
        <ul className="divide-y divide-white/10">
          {rows.map(r => (
            <li key={`${r.company_id} ${r.email}`} className="flex items-start justify-between gap-3 px-2.5 py-1.5 text-[13px]">
              <span className="min-w-0">
                <span className="block truncate font-medium">{r.name}</span>
                <span className="block truncate text-[11.5px] text-white/60">{r.email}</span>
                <span className="block truncate text-[11.5px] text-white/60">{r.company}</span>
              </span>
              <span className="shrink-0 text-right text-[11.5px] text-white/60">
                <span className={clsx("block font-semibold", r.status === "ACTIVE" ? "text-emerald-300" : "text-white/50")}>{STATUS[r.status]}</span>
                <span className="block">Last login</span>
                <span className="block">{shown(r.last_login)}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// with the year: an old sign-in must not look like a recent one. The file's form sorts by date.
const IST = { timeZone: "Asia/Kolkata" } as const;
const stamp = (iso: string) => (iso ? new Date(iso).toLocaleString("sv-SE", IST).slice(0, 16) : "");
const shown = (iso: string) => (iso ? new Date(iso).toLocaleString("en-IN", { ...IST, day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }) : "–");

const ROLE: Record<PersonRow["role"], string> = { ADMIN: "Admin", USER: "User" };
const STATUS: Record<PersonRow["status"], string> = { ACTIVE: "Active", INACTIVE: "Inactive" };

const Count = ({ label, icon: Icon, value }: { label: string; icon: LucideIcon; value: number }) => (
  <Card compact>
    <div className="flex items-center justify-between gap-3">
      <div>
        <div className="text-[12px] font-semibold text-ink-500">{label}</div>
        <div className="tabular text-[28px] font-semibold leading-tight">{value}</div>
        <div className="text-[10.5px] text-ink-400">Active</div>
      </div>
      <Icon aria-hidden className="h-7 w-7 text-gold-400" />
    </div>
  </Card>
);

/** A list of the company names with a search box above it. */
function CompanyFilter({ companies, value, onChange }: { companies: CompanyRow[]; value: string; onChange: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);
  const needle = text.trim().toLowerCase();
  const found = companies.filter(c => c.display_name.toLowerCase().includes(needle));
  const pick = (id: string) => { onChange(id); setOpen(false); setText(""); };
  const option = (id: string, label: string, note?: string) => (
    <li key={id}>
      <button type="button" aria-pressed={id === value} onClick={() => pick(id)}
        className={clsx("flex w-full items-center gap-2 rounded-control px-2.5 py-1.5 text-left text-[13px]", focusRing, id === value ? "bg-gold-400/15 text-gold-200" : "text-white hover:bg-white/10")}>
        <span className="min-w-0 flex-1 truncate">{label}</span>{note && <span className="text-[10.5px] text-white/50">{note}</span>}
      </button>
    </li>
  );
  return (
    <div ref={box} className="relative" onKeyDown={e => { if (e.key === "Escape") setOpen(false); }}>
      <Button size="sm" aria-expanded={open} icon={<Building2 className="h-4 w-4" />} onClick={() => setOpen(v => !v)}>
        <span className="max-w-40 truncate">{companies.find(c => c.company_id === value)?.display_name ?? "All Companies"}</span>
        <ChevronDown aria-hidden className="h-3.5 w-3.5" />
      </Button>
      {open && (
        <div className="absolute right-0 top-full z-20 mt-1 w-64 rounded-card border border-gold-400/50 bg-forest-950 p-2 shadow-pop">
          <label className="relative block">
            <Search aria-hidden className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-ink-400" />
            <Input autoFocus type="search" aria-label="Search company" placeholder="Search company" value={text} onChange={e => setText(e.target.value)}
              onKeyDown={e => { if (e.key === "Enter" && needle && found[0]) pick(found[0].company_id); }} className="!pl-8 text-[13px]" />
          </label>
          <ul className="mt-1.5 max-h-56 space-y-0.5 overflow-y-auto">
            {!needle && option("", "All Companies")}
            {found.map(c => option(c.company_id, c.display_name, c.status === "ACTIVE" ? undefined : "Inactive"))}
            {!found.length && <li className="px-2.5 py-2 text-[12.5px] text-white/60">No company matches.</li>}
          </ul>
        </div>
      )}
    </div>
  );
}
