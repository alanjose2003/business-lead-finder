import { useState } from "react";
import { useMatch, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRight, Info, LayoutDashboard, Loader2, Plus, ShieldCheck, UserRound } from "lucide-react";
import clsx from "clsx";
import { Button, Card, Dialog, Skeleton, focusRing } from "./ui";
import { api } from "../lib/api";
import CompanyForm from "./CompanyForm";
import CompanyInfo from "./CompanyInfo";
import CompanyLogo from "./CompanyLogo";
import { useAuth } from "../lib/auth";
import { useParentOverview } from "../lib/parent";

/** The active companies; each opens its workspace. The two headings open the lists of all companies and of all people. Beside the content on wide screens, above it on narrow ones. */
export default function CompanyList() {
  const q = useParentOverview();
  const all = q.data?.companies;
  const list = all?.filter(c => c.status === "ACTIVE");
  const navigate = useNavigate();
  const view = useMatch("/parent/:view")?.params.view;
  const qc = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [infoId, setInfoId] = useState("");
  const { openCompany, openUser, actingAs, companyId } = useAuth();
  const [openingId, setOpeningId] = useState("");
  const [choosingId, setChoosingId] = useState("");   // the company whose panel is being picked
  const choosing = all?.find(c => c.company_id === choosingId);
  const open = async (id: string, userId: string) => {
    setChoosingId("");
    setOpeningId(id);
    if (userId || (actingAs && id === companyId)) await openUser(userId, id);
    else await openCompany(id);
    setOpeningId("");
  };
  // the company being looked at; the parent dashboard shows the parent company, so that is the default
  const selectedId = openingId || companyId || (view ? "" : all?.find(c => c.is_parent)?.company_id);
  const info = all?.find(c => c.company_id === infoId); // always the latest data, so saved changes show
  // from inside a company, its pages have to be left first; the heading of the open list closes it again
  const show = async (name: "companies" | "users") => {
    if (companyId) await openCompany("");
    navigate(view === name ? "/parent" : `/parent/${name}`);
  };
  const heading = (name: "companies" | "users", label: string, count: number | undefined) => (
    <button type="button" aria-pressed={view === name} onClick={() => void show(name)} title={`Show all ${label.toLowerCase()}`}
      className={clsx("flex flex-1 items-center justify-center gap-1.5 rounded-control px-2 py-1.5 text-[13px] font-semibold", focusRing, view === name ? "bg-gold-400/15 text-gold-200 ring-1 ring-inset ring-gold-400/50" : "text-white/80 hover:bg-gold-400/10 hover:text-white")}>
      {label}{count !== undefined && <span className="tabular rounded-full bg-white/10 px-1.5 text-[11px]">{count}</span>}
    </button>
  );
  const reload = () => qc.invalidateQueries({ queryKey: ["parent"] });
  return (
    <aside className="flex flex-col lg:sticky lg:top-[4.5rem] lg:h-[calc(100dvh-7.6rem)] lg:w-72 lg:shrink-0">
      <Card compact className="flex flex-1 flex-col [&>div]:flex [&>div]:min-h-0 [&>div]:flex-1 [&>div]:flex-col [&>div]:gap-2">
        <div className="flex items-stretch gap-1 border-b border-white/15 pb-2">
          {heading("companies", "Companies", list?.length)}
          <span aria-hidden className="w-px shrink-0 bg-white/20" />
          {heading("users", "Users", q.data?.summary.users)}
        </div>
        {q.error ? <button type="button" onClick={() => void q.refetch()} className={clsx("text-sm underline", focusRing)}>Could not load. Try again</button>
          : !list ? <Skeleton className="h-24" />
          : !list.length ? <p className="text-sm text-ink-500">No active companies.</p> : (
          <nav aria-label="Companies" className="max-h-40 min-h-0 overflow-y-auto lg:max-h-none">
            <ul className="space-y-1">
              {list.map(c => (
                <li key={c.company_id} className={clsx("flex items-center gap-1 rounded-card border pr-1 transition-colors", c.company_id === selectedId
                  ? "border-gold-400/80 bg-gold-400/15 shadow-[inset_3px_0_0_var(--color-gold-400)]"
                  : "border-white/10 bg-white/[0.04] hover:border-gold-400/50 hover:bg-gold-400/10")}>
                  <button type="button" onClick={() => setChoosingId(c.company_id)} aria-haspopup="dialog" disabled={Boolean(openingId)} title={`Open ${c.display_name}`} aria-current={c.company_id === selectedId ? "true" : undefined}
                    className={clsx("flex min-w-0 flex-1 items-center gap-2.5 rounded-card px-2 py-2 text-left text-sm disabled:cursor-wait", focusRing)}>
                    <span className="relative shrink-0">
                      <CompanyLogo logo={c.logo_url} name={c.display_name} className="h-11 w-14 rounded-xl text-sm" />
                      <span aria-hidden className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-emerald-500 ring-2 ring-forest-900" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className="truncate font-medium">{c.display_name}</span>
                        {c.is_parent && <span className="shrink-0 rounded-full bg-gold-400/15 px-1.5 py-px text-[10px] font-semibold text-gold-200">Parent</span>}
                      </span>
                      <span className="block truncate text-[10.5px] text-ink-500">{c.total_users} {c.total_users === 1 ? "user" : "users"} · {c.converted_leads === undefined ? `${c.total_leads} leads` : `${c.converted_leads} converted`}</span>
                    </span>
                    {openingId === c.company_id && <Loader2 aria-label="Opening" className="h-4 w-4 animate-spin" />}
                  </button>
                  <button type="button" onClick={() => setInfoId(c.company_id)} aria-label={`Details of ${c.display_name}`} title="Company Details"
                    className={clsx("grid h-8 w-8 shrink-0 place-items-center rounded-full hover:bg-gold-400/15", focusRing)}>
                    <Info className="h-4 w-4" />
                  </button>
                </li>
              ))}
            </ul>
          </nav>
        )}
        <Button variant="primary" className="w-full lg:mt-auto" icon={<Plus className="h-4 w-4" />} onClick={() => setAdding(true)}>Add Company</Button>
      </Card>
      {adding && <CompanyForm onClose={() => setAdding(false)} onSaved={() => { setAdding(false); void reload(); }} />}
      <Dialog open={Boolean(choosing)} onClose={() => setChoosingId("")} title={choosing?.display_name ?? ""} description="Which panel do you want to open?" size="sm" premium>
        {choosing && <PanelChoice key={choosing.company_id} companyId={choosing.company_id} onPick={userId => void open(choosing.company_id, userId)} />}
      </Dialog>
      {info && <CompanyInfo key={info.company_id} company={info} onClose={() => setInfoId("")} />}
    </aside>
  );
}

type Person = { user_id?: string; email: string; full_name: string; role: string; account_status: string };
const CHOICE = "flex w-full items-center gap-3 rounded-card border border-white/15 bg-white/[0.06] px-3 py-2.5 text-left text-sm text-white transition-colors hover:border-gold-400 hover:bg-gold-400/10";

/** Admin panel, or the panel of one of the company's users. */
function PanelChoice({ companyId, onPick }: { companyId: string; /** '' = the admin panel */ onPick: (userId: string) => void }) {
  const [users, setUsers] = useState(false);
  const q = useQuery({
    queryKey: ["parent", "company", companyId], enabled: users, staleTime: 60_000,
    queryFn: () => api<{ users: Person[] }>("getCompanyDetail", { target_company_id: companyId }),
  });
  const people = (q.data?.users ?? []).filter(u => u.role === "USER" && u.account_status === "ACTIVE");
  return (
    <div className="space-y-2">
      <button type="button" onClick={() => onPick("")} className={clsx(CHOICE, focusRing)}>
        <ShieldCheck aria-hidden className="h-5 w-5 shrink-0 text-gold-400" />
        <span className="flex-1"><span className="block font-semibold">Admin Panel</span><span className="block text-[11.5px] text-white/65">The company's overview and team</span></span>
        <ChevronRight aria-hidden className="h-4 w-4 text-white/50" />
      </button>
      <button type="button" onClick={() => setUsers(v => !v)} aria-expanded={users} className={clsx(CHOICE, focusRing, users && "border-gold-400 bg-gold-400/10")}>
        <LayoutDashboard aria-hidden className="h-5 w-5 shrink-0 text-gold-400" />
        <span className="flex-1"><span className="block font-semibold">User Panel</span><span className="block text-[11.5px] text-white/65">Work as one of its users</span></span>
        <ChevronRight aria-hidden className={clsx("h-4 w-4 text-white/50 transition-transform", users && "rotate-90")} />
      </button>
      {users && (q.isError ? <button type="button" onClick={() => void q.refetch()} className={clsx("text-sm text-white underline", focusRing)}>Could not load the users. Try again</button>
        : !q.data ? <Skeleton className="h-10" />
        : !people.length ? <p className="px-1 text-sm text-white/70">This company has no active users yet.</p>
        : people.some(u => !u.user_id) ? <p className="px-1 text-sm text-white/70">Publish the latest Apps Script to open a user's panel.</p>
        : (
          <ul className="max-h-56 space-y-1 overflow-y-auto pl-4">
            {people.map(u => (
              <li key={u.email}>
                <button type="button" onClick={() => onPick(u.user_id!)} className={clsx(CHOICE, "py-2", focusRing)}>
                  <UserRound aria-hidden className="h-4 w-4 shrink-0 text-gold-200" />
                  <span className="min-w-0 flex-1"><span className="block truncate font-medium">{u.full_name || u.email.split("@")[0]}</span><span className="block truncate text-[11px] text-white/60">{u.email}</span></span>
                </button>
              </li>
            ))}
          </ul>
        ))}
    </div>
  );
}
