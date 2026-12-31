import { useState } from "react";
import { Info } from "lucide-react";
import clsx from "clsx";
import CompanyInfo from "../../components/CompanyInfo";
import CompanyLogo from "../../components/CompanyLogo";
import { useParentPanel } from "../../components/ParentLayout";
import { Button, Card } from "../../components/ui";
import { type CompanyRow } from "../../lib/parent";

/** Every company, active or not. The only place an inactive one is listed, so its details (and Activate) are here. */
export default function ParentCompanies() {
  const { overview } = useParentPanel();
  const [infoId, setInfoId] = useState("");
  const all = overview.companies;
  const info = all.find(c => c.company_id === infoId);
  const section = (title: string, rows: CompanyRow[]) => (
    <section aria-label={title} className="min-w-0 rounded-card border border-white/10">
      <h2 className="sticky top-0 rounded-t-card border-b border-white/10 bg-forest-900 px-2.5 py-1.5 text-[13px] font-semibold text-gold-200">{title} ({rows.length})</h2>
      {!rows.length ? <p className="py-4 text-center text-sm text-ink-500">No {title.toLowerCase()}.</p> : (
        <ul className="space-y-1.5 p-1.5">
          {rows.map(c => (
            <li key={c.company_id} className="flex items-center gap-3 rounded-card border border-white/10 bg-white/[0.04] px-3 py-2">
              <CompanyLogo logo={c.logo_url} name={c.display_name} className="h-10 w-12 rounded-xl text-sm" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{c.display_name}</span>
                <span className="block truncate text-[11.5px] text-white/60">{[c.admin_name, c.admin_email].filter(Boolean).join(" · ") || "No admin"}</span>
                <span className="block truncate text-[11.5px] text-white/60">{c.total_users} {c.total_users === 1 ? "user" : "users"} · {c.converted_leads === undefined ? `${c.total_leads} leads` : `${c.converted_leads} converted`}</span>
              </span>
              <span className="flex shrink-0 flex-col items-end gap-1">
                <span className={clsx("rounded-full px-2 py-0.5 text-[11px] font-semibold", c.status === "ACTIVE" ? "bg-emerald-500/20 text-emerald-300" : "bg-white/10 text-white/70")}>
                  {c.status === "ACTIVE" ? "Active" : c.status === "PROVISIONING" ? "Setting Up" : "Inactive"}
                </span>
                <Button size="sm" icon={<Info className="h-4 w-4" />} aria-label={`Details of ${c.display_name}`} onClick={() => setInfoId(c.company_id)}>Details</Button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );

  return (
    <div className="flex flex-col lg:h-[calc(100dvh-7.6rem)]">
      <h1 className="sr-only">Companies</h1>
      <Card compact title="Company List" className="flex min-h-64 flex-1 flex-col [&>div]:min-h-0 [&>div]:flex-1 [&>div]:overflow-auto">
        <div className="grid items-start gap-3 lg:grid-cols-2">
          {section("Active Companies", all.filter(c => c.status === "ACTIVE"))}
          {section("Inactive Companies", all.filter(c => c.status !== "ACTIVE"))}
        </div>
      </Card>
      {info && <CompanyInfo key={info.company_id} company={info} onClose={() => setInfoId("")} />}
    </div>
  );
}
