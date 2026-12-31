
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import clsx from "clsx";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  ArrowDown, ArrowUp, ArrowUpDown, Download, ExternalLink,
  MapPin, Phone, Plus, Search, Tags, Trash2, X,
} from "lucide-react";
import { LeadWhatsAppButton } from "../components/whatsapp/Chat";
import { SocialLinkIcon } from "../components/SocialIcons";
import { api } from "../lib/api";
import type { Lead, ListParams, OverviewFilters, Paged } from "../lib/types";
import { downloadText, formatDate, humanize, safeUrl, splitLinks, splitPhones, formatDay, todayYmd, googleSearchUrl } from "../lib/format";
import { useDebounced } from "../lib/hooks";
import {
  DEFAULT_LEAD_STATUSES, useAddLeadStatus, useCategories, useDeleteLeadStatus, useMyLeadStatuses,
  fetchLead,
} from "../lib/queries";

import { useAuth } from "../lib/auth";
import { dropRows, patchRow, reloadWhenIdle } from "../lib/optimistic";
import {
  Button, ButtonLink, Card, Dialog, Drawer, EmptyState, ErrorState,
  ExtLink, Field, Input, PageHeader, Pagination, PriorityBadge,
  Select, StatusBadge, TableSkeleton, fieldClass, showError,
} from "../components/ui";

const PAGE_SIZE = 25;

type SortKey = "business_name" | "discovered_at" | "lead_priority";

type LeadsProps = {
  /** Shown inside an Overview popup: no page title, compact header. */
  embedded?: boolean;
  /** Starting filter values (the user can still change them). */
  initial?: Partial<Pick<OverviewFilters, "main_category" | "subcategory" | "city" | "status" | "priority">>;
  /** Fixed extra filters from the Overview (not shown as inputs here). */
  scope?: Pick<ListParams, "website" | "discovered_by">;
  /** Embedded only: open this lead's panel at once (used when a follow-up notification is opened from the Overview). */
  openLeadId?: string;
};

export default function Leads({ embedded = false, initial, scope, openLeadId }: LeadsProps = {}) {
  const queryClient = useQueryClient();

  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [mainCategory, setMainCategory] = useState(initial?.main_category ?? "");
  const [subcategory, setSubcategory] = useState(initial?.subcategory ?? "");
  const [city, setCity] = useState(initial?.city ?? "");
  const [priority, setPriority] = useState<string>(initial?.priority ?? "");
  const [status, setStatus] = useState(initial?.status ?? "");
  const [sortBy, setSortBy] = useState<SortKey>("discovered_at");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Lead | null>(null);

  // /leads?lead=<business_id> opens that lead (used by the follow-up notifications).
  const [searchParams, setSearchParams] = useSearchParams();
  const leadParam = embedded ? (openLeadId ?? null) : searchParams.get("lead");
  useEffect(() => {
    if (!leadParam) return;
    let cancelled = false;
    // Open at once from a list already loaded on this page, else from the prefetched/cached lead, else fetch it.
    const cached = queryClient.getQueriesData<Paged<Lead>>({ queryKey: ["leads"] })
      .flatMap(([, d]) => d?.items ?? []).find((l) => l.business_id === leadParam);
    if (cached) { setSelected(cached); return; }
    fetchLead(queryClient, leadParam)
      .then((lead) => { if (!cancelled) setSelected(lead); })
      .catch(showError);
    return () => { cancelled = true; };
  }, [leadParam]);
  const savedInPanel = useRef(false);
  const closeLead = () => {
    setSelected(null);
    // Saving left the lists alone so the panel stayed put: refresh them now that it is closed (only if something was saved).
    if (savedInPanel.current) {
      savedInPanel.current = false;
      void queryClient.invalidateQueries({ queryKey: ["leads"] });
      void queryClient.invalidateQueries({ queryKey: ["overview"] });
      void queryClient.invalidateQueries({ queryKey: ["daily-leads"] });
    }
    if (leadParam && !embedded) {
      searchParams.delete("lead");
      setSearchParams(searchParams, { replace: true });
    }
  };

  const debouncedSearch = useDebounced(search, 400);
  const catalog = useCategories();

  // Custom status options belonging to the signed-in user only.
  const customStatusesQuery = useMyLeadStatuses();
  const customStatuses = customStatusesQuery.data ?? [];

  // Combine default statuses and this user's custom statuses.
  const availableStatuses = Array.from(
    new Set([...DEFAULT_LEAD_STATUSES, ...customStatuses])
  );

  // Any filter change goes back to page 1.
  useEffect(() => {
    setPage(1);
  }, [
    debouncedSearch,
    category,
    mainCategory,
    subcategory,
    city,
    priority,
    status,
    sortBy,
    sortDir,
  ]);

  const filters: ListParams = {
    search: debouncedSearch.trim(),
    category,
    main_category: mainCategory,
    subcategory,
    city,
    priority,
    status,
    ...scope,
  };

  const params: ListParams = {
    ...filters,
    sortBy,
    sortDir,
    page,
    pageSize: PAGE_SIZE,
  };

  const q = useQuery({
    queryKey: ["leads", params],
    queryFn: () => api<Paged<Lead>>("listLeads", params),
    placeholderData: keepPreviousData,
  });

  const exportCsv = useMutation({
    mutationFn: () =>
      api<{ filename: string; rowCount: number; csv: string }>(
        "exportLeadsCsv",
        filters
      ),

    onSuccess: (r) => {
      downloadText(r.filename, r.csv);
      toast.success(
        `Exported ${r.rowCount} lead${r.rowCount === 1 ? "" : "s"}.`
      );
    },

    onError: showError,
  });

  const facets = q.data?.facets;

  // Statuses already assigned to any lead (shared, may include other users' custom statuses),
  // so the filter can still find those leads.
  const assignedStatuses = [
    ...(facets?.assigned_lead_statuses ?? []),
    ...(q.data?.items ?? []).map((lead) => lead.lead_status),
  ].filter(Boolean);

  const filterStatuses = Array.from(
    new Set([...availableStatuses, ...assignedStatuses])
  ).sort();

  const hasFilters = Boolean(
    search ||
    category ||
    mainCategory ||
    subcategory ||
    city ||
    priority ||
    status
  );

  const clearFilters = () => {
    setSearch("");
    setCategory("");
    setMainCategory("");
    setSubcategory("");
    setCity("");
    setPriority("");
    setStatus("");
  };

  // Main categories: the fixed list; subcategories: only those
  // belonging to the selected main category.
  const mainOptions =
    catalog.data?.mains.map((m) => m.name) ??
    facets?.main_categories ??
    [];

  const subOptions = mainCategory
    ? catalog.data?.mains.find((m) => m.name === mainCategory)?.subs.map(
      (s) => s.name
    ) ?? []
    : catalog.data?.mains.flatMap((m) =>
      m.subs.map((s) => s.name)
    ) ??
    facets?.subcategories ??
    [];

  const toggleSort = (key: SortKey) => {
    if (sortBy === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortBy(key);
      setSortDir(key === "business_name" ? "asc" : "desc");
    }
  };

  // Leads ticked for deletion (id -> name, so the confirmation can name them), across pages.
  const [picked, setPicked] = useState<Record<string, string>>({});
  const { can, isAdmin } = useAuth();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const pickedIds = Object.keys(picked);
  const pageLeads = q.data?.items ?? [];
  const allOnPagePicked = pageLeads.length > 0 && pageLeads.every((l) => picked[l.business_id] !== undefined);
  const togglePick = (lead: Lead) => setPicked((prev) => {
    const next = { ...prev };
    if (next[lead.business_id] !== undefined) delete next[lead.business_id];
    else next[lead.business_id] = lead.business_name;
    return next;
  });
  const togglePage = () => setPicked((prev) => {
    const next = { ...prev };
    for (const l of pageLeads) { if (allOnPagePicked) delete next[l.business_id]; else next[l.business_id] = l.business_name; }
    return next;
  });

  const deleteLeads = useMutation({
    mutationKey: ["delete-leads"],
    mutationFn: (ids: string[]) => api<{ deleted: number; not_found: string[] }>("deleteLeads", { business_ids: ids }),
    // The rows and the confirmation go at once; they come back if the server refuses.
    onMutate: async (ids) => {
      if (selected && ids.includes(selected.business_id)) setSelected(null);
      setPicked({});
      setConfirmDelete(false);
      return { undo: await dropRows(queryClient, [["leads"]], ids) };
    },
    onSuccess: (r) => {
      toast.success(`Deleted ${r.deleted} lead${r.deleted === 1 ? "" : "s"} from the sheet.`);
      setPage(1);
    },
    onError: (e, _ids, context) => { context?.undo(); showError(e); },
    onSettled: () => reloadWhenIdle(queryClient, ["delete-leads"], [["leads"], ["overview"], ["daily-leads"]]),
  });

  const onSaved = (lead: Lead) => {
    savedInPanel.current = true;
    setSelected(lead);

    queryClient.setQueryData<Paged<Lead>>(
      ["leads", params],
      (old) =>
        old
          ? {
            ...old,
            items: old.items.map((i) =>
              i.business_id === lead.business_id ? lead : i
            ),
          }
          : old
    );

    // Mark the lists out of date without reloading them now: a reload behind the open panel made the page jump.
    void queryClient.invalidateQueries({ queryKey: ["leads"], refetchType: "none" });
    void queryClient.invalidateQueries({ queryKey: ["overview"], refetchType: "none" });
    queryClient.setQueryData(["lead", lead.business_id], lead);
  };

  const SortHeader = ({
    k,
    children,
  }: {
    k: SortKey;
    children: string;
  }) => (
    <button
      onClick={() => toggleSort(k)}
      className="inline-flex items-center gap-1 rounded font-semibold hover:text-ink-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/40"
    >
      {children}

      {sortBy !== k ? (
        <ArrowUpDown className="h-3.5 w-3.5 text-ink-300" />
      ) : sortDir === "asc" ? (
        <ArrowUp className="h-3.5 w-3.5" />
      ) : (
        <ArrowDown className="h-3.5 w-3.5" />
      )}
    </button>
  );

  return (
    <>
      {embedded ? (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-ink-600" aria-live="polite">
            {q.data ? (
              <><span className="font-semibold text-ink-900">{q.data.total.toLocaleString()}</span> matching lead{q.data.total === 1 ? "" : "s"}</>
            ) : "Loading leads…"}
          </p>
          {/* Popup: search only; the Overview filters are applied through initial/scope. */}
          <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
            <div className="relative w-full sm:w-72">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
            <Input
              className="pl-9"
              placeholder="Search by business name…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Search leads"
            />
          </div>
            <Button
              icon={<Download className="h-4 w-4" />}
              loading={exportCsv.isPending}
              onClick={() => exportCsv.mutate()}
            >
              Export CSV
            </Button>
          </div>
        </div>
      ) : (
        <PageHeader
          title="Qualified Leads"
          description="Businesses checked and confirmed to have no website of their own."
          actions={
            <Button
              variant="primary"
              icon={<Download className="h-4 w-4" />}
              loading={exportCsv.isPending}
              onClick={() => exportCsv.mutate()}
            >
              Export CSV
            </Button>
          }
        />
      )}

      {/* LEAD FILTERS (full page only) */}
      {!embedded && <Card className="mb-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 2xl:grid-cols-[2fr_1fr_1fr_1fr_1fr_1fr_1fr_auto]">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />

            <Input
              className="pl-9"
              placeholder="Search name, phone, address…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Search leads"
            />
          </div>

          <Select
            value={mainCategory}
            onChange={(e) => {
              setMainCategory(e.target.value);
              setSubcategory("");
            }}
            aria-label="Main category"
          >
            <option value="">All Main Categories</option>
            {mainOptions.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>

          <Select
            value={subcategory}
            onChange={(e) => setSubcategory(e.target.value)}
            aria-label="Subcategory"
          >
            <option value="">All Subcategories</option>
            {subOptions.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>

          <Select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            aria-label="Category as searched"
          >
            <option value="">Any Search Category</option>
            {facets?.categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>

          <Select
            value={city}
            onChange={(e) => setCity(e.target.value)}
            aria-label="City"
          >
            <option value="">All Cities</option>
            {(city && !facets?.cities.includes(city) ? [city, ...(facets?.cities ?? [])] : facets?.cities)?.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>

          <Select
            value={priority}
            onChange={(e) => setPriority(e.target.value)}
            aria-label="Priority"
          >
            <option value="">All Priorities</option>
            {(facets?.priorities ?? ["HIGH", "MEDIUM", "LOW"]).map((p) => (
              <option key={p} value={p}>
                {humanize(p)}
              </option>
            ))}
          </Select>

          <Select
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            aria-label="Lead status"
          >
            <option value="">All Statuses</option>
            {filterStatuses.map((s) => (
              <option key={s} value={s}>
                {humanize(s)}
              </option>
            ))}
          </Select>

          <Button
            variant="ghost"
            onClick={clearFilters}
            disabled={!hasFilters}
            icon={<X className="h-4 w-4" />}
          >
            Clear
          </Button>
        </div>
      </Card>}

      {/* LEADS TABLE */}
      <section className="card-dark relative overflow-hidden rounded-card border border-forest-700/60 bg-gradient-to-br from-forest-950 via-forest-900 to-forest-800 text-white shadow-card">
        {pickedIds.length > 0 && (
          <div className="anim-fade flex flex-wrap items-center justify-between gap-2 border-b border-brand-200 bg-brand-50 px-4 py-2.5 text-sm">
            <span className="font-medium text-brand-900">{pickedIds.length} selected</span>
            <div className="flex items-center gap-2">
              <Button variant="ghost" onClick={() => setPicked({})}>Clear Selection</Button>
              {can("EDIT_LEADS") && (
                <Button variant="danger" icon={<Trash2 className="h-4 w-4" />} onClick={() => setConfirmDelete(true)}>
                  Delete Selected
                </Button>
              )}
            </div>
          </div>
        )}
        {q.isPending ? (
          <TableSkeleton />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : q.data.items.length === 0 ? (
          <EmptyState
            title={
              hasFilters
                ? "No Leads Match These Filters"
                : "No Qualified Leads Yet"
            }
            message={
              hasFilters
                ? "Try clearing the filters."
                : "Leads appear here after the automation finds businesses with no website."
            }
            action={
              hasFilters ? (
                <Button onClick={clearFilters}>Clear Filters</Button>
              ) : undefined
            }
          />
        ) : (
          <div
            className={
              q.isPlaceholderData
                ? "opacity-60 transition-opacity"
                : "transition-opacity"
            }
          >
            {/* Desktop table */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-ink-200 bg-ink-50 text-[12px] font-semibold text-ink-500">
                  <tr>
                    <th className="w-10 py-3 pl-4">
                      <input
                        type="checkbox"
                        checked={allOnPagePicked}
                        onChange={togglePage}
                        aria-label="Select all leads on this page"
                        className="block h-4 w-4 cursor-pointer rounded border-ink-300 accent-brand-600"
                      />
                    </th>
                    <th className="px-4 py-3">
                      <SortHeader k="business_name">
                        Business Name
                      </SortHeader>
                    </th>

                    <th className="px-4 py-3 font-medium">Category</th>
                    <th className="px-4 py-3 font-medium">City</th>
                    <th className="px-4 py-3 font-medium">Phone</th>

                    <th className="px-4 py-3">
                      <SortHeader k="lead_priority">
                        Priority
                      </SortHeader>
                    </th>

                    <th className="px-4 py-3 font-medium">Status</th>
                    {isAdmin && <th className="px-4 py-3 font-medium">Discovered By</th>}

                    <th className="px-4 py-3">
                      <SortHeader k="discovered_at">
                        Discovered
                      </SortHeader>
                    </th>
                  </tr>
                </thead>

                <tbody className="divide-y divide-ink-100">
                  {q.data.items.map((lead) => (
                    <tr
                      key={lead.business_id}
                      onClick={() => setSelected(lead)}
                      className={clsx("cursor-pointer hover:bg-brand-50/40", picked[lead.business_id] !== undefined && "bg-brand-50/60")}
                    >
                      <td className="w-10 py-3 pl-4" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          checked={picked[lead.business_id] !== undefined}
                          onChange={() => togglePick(lead)}
                          aria-label={`Select ${lead.business_name}`}
                          className="block h-4 w-4 cursor-pointer rounded border-ink-300 accent-brand-600"
                        />
                      </td>
                      <td className="max-w-64 px-4 py-3 font-medium text-ink-900">
                        <div className="flex items-center gap-2">
                          <span className="min-w-0 truncate">{lead.business_name}</span>
                          <LeadWhatsAppButton lead={lead} className="shrink-0" />
                        </div>
                      </td>

                      <td className="max-w-48 px-4 py-3 text-ink-600">
                        <div className="truncate">
                          {lead.subcategory || lead.category || "—"}
                        </div>

                        {lead.main_category && (
                          <div className="truncate text-xs text-ink-400">
                            {lead.main_category}
                          </div>
                        )}
                      </td>

                      <td className="px-4 py-3 text-ink-600">
                        {lead.city || "—"}
                      </td>

                      <td className="px-4 py-3 text-ink-600">
                        {lead.phone ? (
                          splitPhones(lead.phone).map((n) => (
                            <div key={n} className="whitespace-nowrap">
                              {n}
                            </div>
                          ))
                        ) : (
                          <span className="text-ink-400">—</span>
                        )}
                      </td>

                      <td className="px-4 py-3">
                        <PriorityBadge value={lead.lead_priority} />
                      </td>

                      <td className="px-4 py-3">
                        <StatusBadge value={lead.lead_status} />
                      </td>
                      {isAdmin && (
                        <td className="whitespace-nowrap px-4 py-3 text-[13px] text-ink-700">
                          {lead.discovered_by_name || lead.discovered_by_email
                            ? <span className="flex items-center gap-2" title={lead.discovered_by_email}><span aria-hidden className="flex h-5 w-5 items-center justify-center rounded-full bg-forest-800 text-[9px] font-semibold text-gold-200">{(lead.discovered_by_name || lead.discovered_by_email || "?").split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase()}</span>{lead.discovered_by_name || lead.discovered_by_email}</span>
                            : <span className="text-ink-400">Unattributed</span>}
                        </td>
                      )}

                      <td className="whitespace-nowrap px-4 py-3 text-ink-500">
                        {formatDate(lead.discovered_at)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile cards */}
            <ul className="divide-y divide-ink-100 md:hidden">
              {q.data.items.map((lead) => (
                <li key={lead.business_id} className={clsx("flex items-start", picked[lead.business_id] !== undefined && "bg-brand-50/60")}>
                  <input
                    type="checkbox"
                    checked={picked[lead.business_id] !== undefined}
                    onChange={() => togglePick(lead)}
                    aria-label={`Select ${lead.business_name}`}
                    className="ml-4 mt-4 h-4 w-4 shrink-0 cursor-pointer rounded border-ink-300 accent-brand-600"
                  />
                  <button
                    onClick={() => setSelected(lead)}
                    className="min-w-0 flex-1 px-3 py-3 text-left hover:bg-ink-50"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-medium text-ink-900">
                        {lead.business_name}
                      </span>

                      <PriorityBadge value={lead.lead_priority} />
                    </div>

                    <div className="mt-1 text-xs text-ink-500">
                      {[lead.subcategory || lead.category, lead.city]
                        .filter(Boolean)
                        .join(" · ")}
                    </div>

                    <div className="mt-2 flex items-center justify-between text-xs">
                      <span className="text-ink-600">
                        {lead.phone || "No Phone Yet"}
                      </span>

                      <StatusBadge value={lead.lead_status} />
                    </div>
                  </button>
                  <LeadWhatsAppButton lead={lead} className="flex shrink-0 items-start pr-3 pt-3" />
                </li>
              ))}
            </ul>

            <Pagination
              page={q.data.page}
              pageSize={q.data.pageSize}
              total={q.data.total}
              onPage={setPage}
            />
          </div>
        )}
      </section>

      <Dialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title={`Delete ${pickedIds.length} lead${pickedIds.length === 1 ? "" : "s"}?`}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmDelete(false)}>Cancel</Button>
            <Button variant="danger" icon={<Trash2 className="h-4 w-4" />} onClick={() => deleteLeads.mutate(pickedIds)}>
              Delete
            </Button>
          </>
        }
      >
        <p className="text-sm text-ink-700">
          {pickedIds.length === 1 ? "This lead is" : "These leads are"} removed from the Qualified Leads sheet. This cannot be undone.
          A later run can find {pickedIds.length === 1 ? "this business" : "these businesses"} again.
        </p>
        <ul className="mt-3 max-h-40 list-inside list-disc overflow-y-auto text-sm text-ink-600">
          {pickedIds.slice(0, 8).map((id) => <li key={id}>{picked[id]}</li>)}
        </ul>
        {pickedIds.length > 8 && <p className="mt-1 text-xs text-ink-500">and {pickedIds.length - 8} more</p>}
      </Dialog>

      <LeadDrawer
        lead={selected}
        statuses={Array.from(
          new Set([
            ...availableStatuses,
            ...(selected?.lead_status ? [selected.lead_status] : []),
          ])
        )}
        statusesError={customStatusesQuery.error?.message}
        onClose={closeLead}
        onSaved={onSaved}
      />
    </>
  );
}

/** A titled block of the lead panel. */
function PanelSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <h3 className="text-[12px] font-semibold text-ink-500">{title}</h3>
      {children}
    </section>
  );
}

function Detail({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="grid grid-cols-3 gap-3 py-2 text-sm">
      <dt className="text-ink-500">{label}</dt>

      <dd className="col-span-2 break-words text-ink-800">
        {children || <span className="text-ink-400">—</span>}
      </dd>
    </div>
  );
}

function LeadDrawer({
  lead,
  statuses,
  statusesError,
  onClose,
  onSaved,
}: {
  lead: Lead | null;
  statuses: string[];
  statusesError?: string;
  onClose: () => void;
  onSaved: (lead: Lead) => void;
}) {
  const { isAdmin } = useAuth();
  const readOnly = isAdmin;   // administrators look at a lead's details; the people who work the leads edit them
  const queryClient = useQueryClient();
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [leadStatus, setLeadStatus] = useState("");
  const [remarks, setRemarks] = useState("");
  const [followUp, setFollowUp] = useState("");

  useEffect(() => {
    if (!lead) return;

    setPhone(lead.phone);
    setEmail(lead.email);
    setLeadStatus(lead.lead_status || "NEW");
    setRemarks(lead.remarks ?? "");
    setFollowUp(lead.follow_up_date ?? "");
  }, [lead]);

  // A link typed in the Social links field is saved together with everything else by Save changes (or alone with Add).
  const [socialInput, setSocialInput] = useState("");

  const save = useMutation({
    mutationFn: () =>
      api<Lead>("updateLead", {
        business_id: lead!.business_id,
        phone: phone.trim(),
        email: email.trim(),
        lead_status: leadStatus,
        ...(socialInput.trim() ? { add_social_link: socialInput.trim() } : {}),
        // Only what changed, so an unchanged remark or date costs the server nothing.
        ...(remarks.trim() !== (lead!.remarks ?? "").trim() ? { remarks: remarks.trim() } : {}),
        ...(followUp !== (lead!.follow_up_date ?? "") ? { follow_up_date: followUp } : {}),
      }),

    // The list behind the panel shows the change at once; the panel keeps what was typed until the server confirms.
    onMutate: async () => ({ undo: await patchRow(queryClient, [["leads"]], lead!.business_id, { lead_status: leadStatus, phone: phone.trim(), email: email.trim() }) }),

    onSuccess: (updated) => {
      toast.success(
        `Saved. Priority is now ${humanize(updated.lead_priority) || "unchanged"}.`
      );
      setSocialInput("");
      // The bell lists due follow-ups: refresh it after a date change.
      void queryClient.invalidateQueries({ queryKey: ["follow-ups"] });

      onSaved(updated);
    },

    onError: (e, _v, context) => { context?.undo(); showError(e); },
  });

  // Add: saves just the link straight away.
  const addSocial = useMutation({
    mutationFn: () => api<Lead>("updateLead", { business_id: lead!.business_id, add_social_link: socialInput.trim() }),
    onSuccess: (updated) => {
      toast.success("Social link saved.");
      setSocialInput("");
      onSaved(updated);
    },
    onError: showError,
  });

  if (!lead) return null;

  const today = todayYmd();
  const savedDate = lead.follow_up_date ?? "";
  // An existing overdue date may stay; a newly chosen date must be today or later.
  const keepsOverdue = followUp !== "" && followUp === savedDate && savedDate < today;
  const dateError = followUp && !keepsOverdue && followUp < today ? "Choose today or a later date." : undefined;

  const dirty =
    phone.trim() !== lead.phone ||
    email.trim() !== lead.email ||
    leadStatus !== (lead.lead_status || "NEW") ||
    remarks.trim() !== (lead.remarks ?? "").trim() ||
    followUp !== savedDate ||
    socialInput.trim() !== "";

  const findUrl = safeUrl(lead.find_contact_url);
  const osmUrl = safeUrl(lead.source_url);
  // Only Instagram and Facebook links are shown.
  const socials = Array.from(new Set(splitLinks(lead.social_links)))
    .filter((u) => /^https?:\/\/([a-z0-9-]+\.)*(instagram\.com|facebook\.com|fb\.com)(\/|$)/i.test(u));

  const address = [
    lead.address,
    lead.city,
    lead.district,
    lead.state,
  ]
    .filter(Boolean)
    .join(", ");

  return (
    <Drawer
      open
      onClose={onClose}
      title={
        <div>
          <div className="flex items-center gap-2">
            <span className="truncate">{lead.business_name}</span>
            <LeadWhatsAppButton lead={lead} className="shrink-0" />
          </div>

          <div className="mt-0.5 text-xs font-normal text-ink-500">
            {lead.category}
          </div>
        </div>
      }
    >
      {/* 1 Business information · 2 Lead status · 3 Remarks · 4 Follow-up date, saved together */}
      <form
        className="flex min-h-full flex-col"
        onSubmit={(e) => {
          e.preventDefault();
          if (!readOnly && dirty && !dateError) save.mutate();
        }}
      >
        <div className="flex-1 space-y-6 p-5">
          <PanelSection title="Business Information">
            {readOnly && <p className="rounded-control border border-gold-400/50 bg-forest-900/90 px-3 py-2 text-xs font-medium text-gold-200">View only: administrators can look at a lead but not change it.</p>}
            <div className="flex items-center gap-2">
              <PriorityBadge value={lead.lead_priority} />
              <StatusBadge value={lead.lead_status} />
            </div>

            <ButtonLink href={googleSearchUrl(lead.business_name, lead.city, lead.state)} variant="secondary" className="w-full" icon={<Search className="h-4 w-4" />}>
              Search on Google
            </ButtonLink>

            {findUrl && (
              <div className={lead.phone ? "" : "rounded-card border border-brand-200 bg-brand-50 p-3"}>
                <ButtonLink
                  href={findUrl}
                  variant={lead.phone ? "secondary" : "primary"}
                  className="w-full"
                  icon={<MapPin className="h-4 w-4" />}
                >
                  Find Contact on Google Maps
                </ButtonLink>
                {!lead.phone && (
                  <p className="mt-2 text-xs text-brand-600">
                    Open Google Maps, then type the phone number below.
                  </p>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field
                label="Phone"
                hint="Several numbers? Separate them with commas."
              >
                {(id) => (
                  <Input
                    id={id}
                    type="tel"
                    value={phone}
                    readOnly={readOnly}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder={readOnly ? "—" : "Enter phone number"}
                  />
                )}
              </Field>

              <Field label="Email">
                {(id) => (
                  <Input
                    id={id}
                    type="email"
                    value={email}
                    readOnly={readOnly}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={readOnly ? "—" : "name@example.com"}
                  />
                )}
              </Field>
            </div>

          {/* read-only details */}
          <dl className="divide-y divide-ink-100">
            <Detail label="Phone">
              {lead.phone && (
                <ul className="space-y-1">
                  {splitPhones(lead.phone).map((n) => {
                    return (
                      <li
                        key={n}
                        className="flex flex-wrap items-center gap-x-3 gap-y-1"
                      >
                        <a
                          href={`tel:${n.replace(/[^\d+]/g, "")}`}
                          className="inline-flex items-center gap-1 text-brand-600 hover:underline"
                        >
                          <Phone className="h-3.5 w-3.5" />
                          {n}
                        </a>

                      </li>
                    );
                  })}
                </ul>
              )}
            </Detail>

            <Detail label="Email">
              {lead.email && (
                <a
                  href={`mailto:${lead.email}`}
                  className="text-brand-600 hover:underline"
                >
                  {lead.email}
                </a>
              )}
            </Detail>

            <Detail label="Social Links">
              {socials.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  {socials.map((u) => <SocialLinkIcon key={u} url={u} />)}
                </div>
              )}
              <div className={socials.length > 0 ? "mt-3 space-y-2" : "space-y-2"}>
                <div className="flex flex-wrap gap-2 text-xs">
                  {[["Instagram", "instagram.com"], ["Facebook", "facebook.com"]].map(([name, site]) => (
                    <a
                      key={site}
                      href={`https://www.google.com/search?q=${encodeURIComponent(`"${lead.business_name}" ${lead.city} ${name}`)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="rounded-control border border-ink-200 px-2 py-1 font-medium text-brand-600 hover:bg-ink-50"
                    >
                      Search {name}
                    </a>
                  ))}
                </div>
                {/* Not a second <form>: it sits inside the lead form, and a form inside a form can submit the whole page. */}
                {!readOnly && <div className="flex gap-2">
                  <input
                    value={socialInput}
                    onChange={(e) => setSocialInput(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); if (socialInput.trim() && !addSocial.isPending) addSocial.mutate(); } }}
                    placeholder="Paste the Instagram or Facebook link"
                    aria-label="Instagram or Facebook link"
                    className="min-w-0 flex-1 rounded-control border border-ink-200 px-2 py-1 text-xs"
                  />
                  <Button type="button" variant="outline" disabled={!socialInput.trim()} loading={addSocial.isPending} onClick={() => addSocial.mutate()}>Add</Button>
                </div>}
              </div>
            </Detail>

          </dl>

          {/* editable: lead status, remarks and follow-up date sit right above the address */}
          <div className="space-y-5 border-t border-ink-100 py-4">
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2"><span className="text-[13px] font-medium text-ink-700">Lead Status</span><StatusBadge value={leadStatus} /></div>
            <Field
              label="Lead Status"
              hideLabel
              error={statusesError ? `Your custom statuses could not be loaded: ${statusesError}` : undefined}
            >
              {(id) => (
                <Select
                  id={id}
                  value={leadStatus}
                  disabled={readOnly}
                  onChange={(e) => setLeadStatus(e.target.value)}
                >
                  {statuses.map((s) => (
                    <option key={s} value={s}>
                      {humanize(s)}
                    </option>
                  ))}
                </Select>
              )}
            </Field>

            {/* key: start closed and empty for each lead */}
            {!readOnly && <CustomStatusManager
              key={lead.business_id}
              onAdded={setLeadStatus}
              // A status still selected but not saved can be deleted: fall back to the saved one.
              onDeleted={(s) => { if (leadStatus === s) setLeadStatus(lead.lead_status || "NEW"); }}
            />}
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2"><span className="text-[13px] font-medium text-ink-700">Remarks</span></div>
            <Field label="Remarks" hideLabel hint={`Notes about the business or your conversation. ${remarks.length}/2000`}>
              {(id) => (
                <textarea
                  id={id}
                  rows={3}
                  maxLength={2000}
                  value={remarks}
                  readOnly={readOnly}
                  onChange={(e) => setRemarks(e.target.value)}
                  placeholder={readOnly ? "No remarks." : "Example: Spoke to the owner, call back after the festival."}
                  className={clsx(fieldClass, "block resize-y py-2 leading-relaxed")}
                />
              )}
            </Field>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2"><span className="text-[13px] font-medium text-ink-700">Follow-Up Date</span></div>
            <Field
              label="Follow-Up Date"
              hideLabel
              error={dateError}
              hint={followUp ? (
                <>
                  Selected: <span className="font-medium text-ink-700">{formatDay(followUp)}</span>
                  {keepsOverdue && <span className="ml-1 font-medium text-danger-600">(Overdue)</span>}
                </>
              ) : "No follow-up date set."}
            >
              {(id) => (
                <div className="flex gap-2">
                  <Input
                    id={id}
                    type="date"
                    min={keepsOverdue ? undefined : today}
                    value={followUp}
                    disabled={readOnly}
                    onChange={(e) => setFollowUp(e.target.value)}
                    aria-invalid={Boolean(dateError) || undefined}
                  />
                  {followUp && !readOnly && (
                    <Button type="button" variant="ghost" onClick={() => setFollowUp("")}>
                      Clear
                    </Button>
                  )}
                </div>
              )}
            </Field>

            {followUp && (
              <div className="rounded-control border border-ink-200 bg-ink-50 p-3 text-xs leading-relaxed text-ink-600">
                {lead.alert_enabled === false && followUp === savedDate ? (
                  "Reminders are turned off for this lead. Choose a new follow-up date to turn them on."
                ) : (
                  <>
                    On the follow-up date you get a reminder as set in{" "}
                    <Link to="/settings" className="font-medium text-brand-600 hover:underline">Scheduler → Follow-Up Notification Settings</Link>.
                  </>
                )}
                {lead.reminder_status && followUp === savedDate && (
                  <p className={lead.reminder_status === "SENT" ? "mt-1 text-success-700" : "mt-1 text-danger-600"}>
                    {lead.reminder_status === "SENT" ? "Reminder email sent." : `Reminder email: ${lead.reminder_status}`}
                  </p>
                )}
              </div>
            )}
            </div>
          </div>

          <dl className="divide-y divide-ink-100 border-t border-ink-100">
            <Detail label="Address">{address}</Detail>
            <Detail label="Country">{lead.country}</Detail>
            <Detail label="Website Status">{humanize(lead.website_status)}</Detail>
            <Detail label="Main Category">{lead.main_category}</Detail>
            <Detail label="Subcategory">{lead.subcategory}</Detail>
            <Detail label="Searched In">{lead.search_location}</Detail>

            <Detail label="Coordinates">
              {lead.latitude !== undefined &&
                lead.latitude !== "" &&
                lead.longitude !== undefined &&
                lead.longitude !== ""
                ? `${lead.latitude}, ${lead.longitude}`
                : ""}
            </Detail>

            <Detail label="Last Verified">
              {lead.last_verified ? formatDate(lead.last_verified) : ""}
            </Detail>

            <Detail label="Verification Notes">
              <span className="whitespace-pre-wrap text-ink-600">
                {lead.verification_notes}
              </span>
            </Detail>

            <Detail label="Discovery Source">{lead.source}</Detail>
            <Detail label="Discovered">{formatDate(lead.discovered_at)}</Detail>
            {isAdmin && <Detail label="Discovered By">{lead.discovered_by_name ? `${lead.discovered_by_name} (${lead.discovered_by_email})` : "Unattributed (Found Before Tracking Began)"}</Detail>}
            <Detail label="Last Updated">{formatDate(lead.last_updated)}</Detail>

            <Detail label="ID">
              <span className="font-mono text-xs text-ink-500">
                {lead.business_id}
              </span>
            </Detail>
          </dl>

          {osmUrl && (
            <ExtLink
              href={osmUrl}
              className="inline-flex items-center gap-1 text-sm"
            >
              View on OpenStreetMap
              <ExternalLink className="h-3.5 w-3.5" />
            </ExtLink>
          )}
          </PanelSection>


        </div>

        {/* Save stays in reach at the bottom of the panel */}
        {!readOnly && <div className="sticky bottom-0 border-t border-ink-200 bg-white px-5 py-3">
          <Button
            type="submit"
            variant="primary"
            className="w-full"
            loading={save.isPending}
            disabled={!dirty || Boolean(dateError)}
          >
            {dirty ? "Save Changes" : "No Changes to Save"}
          </Button>
        </div>}
      </form>
    </Drawer>
  );
}

/**
 * Lets the user add and delete their own custom statuses from the lead panel.
 * A new status is selected in the dropdown (Save applies it to the lead).
 * Lives inside the lead's form, so it uses plain buttons and handles Enter
 * itself instead of submitting the lead.
 */
function CustomStatusManager({
  onAdded,
  onDeleted,
}: {
  onAdded: (status: string) => void;
  onDeleted: (status: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const mine = useMyLeadStatuses();
  const add = useAddLeadStatus((status) => {
    onAdded(status);
    setName("");
  });
  const remove = useDeleteLeadStatus(onDeleted);

  function submit() {
    const value = name.trim();
    if (!value || add.isPending) return;
    add.mutate(value);
  }

  function onDelete(status: string) {
    if (remove.isPending) return;
    if (!window.confirm(`Delete your custom status "${humanize(status)}"?`)) return;
    remove.mutate(status);
  }

  function close() {
    setOpen(false);
    setName("");
    add.reset();
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="-mt-2 inline-flex items-center gap-1 text-sm font-medium text-brand-600 hover:text-brand-700"
      >
        <Tags className="h-4 w-4" />
        Manage Custom Statuses
      </button>
    );
  }

  const statuses = mine.data ?? [];

  return (
    <div className="-mt-2 space-y-3 rounded-control border border-ink-200 bg-ink-50 p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-semibold text-ink-800">Your Custom Statuses</p>
        <button
          type="button"
          onClick={close}
          className="rounded-md p-1 text-ink-500 hover:bg-ink-200"
          aria-label="Close custom statuses"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <Field
        label="New Custom Status"
        error={add.error?.message}
        hint="Only you see it as an option. It is selected above; click Save to apply it to this lead."
      >
        {(id) => (
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              id={id}
              value={name}
              autoFocus
              maxLength={40}
              autoComplete="off"
              placeholder="Example: Meeting Scheduled"
              onChange={(e) => { setName(e.target.value); if (add.isError) add.reset(); }}
              onKeyDown={(e) => {
                if (e.key === "Enter") { e.preventDefault(); submit(); }
              }}
            />
            <Button
              type="button"
              variant="primary"
              loading={add.isPending}
              disabled={!name.trim()}
              icon={<Plus className="h-4 w-4" />}
              onClick={submit}
            >
              Add
            </Button>
          </div>
        )}
      </Field>

      {mine.isPending ? (
        <p className="text-sm text-ink-500">Loading your statuses…</p>
      ) : mine.isError ? (
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm text-danger-600">Could not load your statuses: {mine.error.message}</p>
          <Button type="button" size="sm" onClick={() => mine.refetch()}>Retry</Button>
        </div>
      ) : statuses.length === 0 ? (
        <p className="text-sm text-ink-500">You haven't added any custom statuses yet.</p>
      ) : (
        <ul className="divide-y divide-ink-200 rounded-md border border-ink-200 bg-white">
          {statuses.map((s) => (
            <li key={s} className="flex items-center justify-between gap-2 px-3 py-1.5">
              <span className="min-w-0 truncate text-sm text-ink-800">{humanize(s)}</span>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => onDelete(s)}
                loading={remove.isPending && remove.variables === s}
                disabled={remove.isPending}
                icon={<Trash2 className="h-4 w-4" />}
                aria-label={`Delete ${humanize(s)}`}
              >
                Delete
              </Button>
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-ink-500">
        A status can't be deleted while a lead has it. Change those leads first.
      </p>
    </div>
  );
}
