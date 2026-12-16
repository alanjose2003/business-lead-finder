
import { useEffect, useState, type ReactNode } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  ArrowDown, ArrowUp, ArrowUpDown, Download, ExternalLink,
  MapPin, MessageCircle, Phone, Search, X, Plus,
} from "lucide-react";
import { api } from "../lib/api";
import type { Lead, ListParams, Paged } from "../lib/types";
import {
  downloadText, formatDate, humanize, safeUrl,
  splitLinks, splitPhones,
} from "../lib/format";
import { useDebounced } from "../lib/hooks";
import { useCategories } from "../lib/queries";
import { waMeLink } from "../lib/whatsapp";
import {
  Button, ButtonLink, Card, Drawer, EmptyState, ErrorState,
  ExtLink, Field, Input, PageHeader, Pagination, PriorityBadge,
  Select, StatusBadge, TableSkeleton, showError,
} from "../components/ui";

const PAGE_SIZE = 25;

const DEFAULT_LEAD_STATUSES = [
  "NEW",
  "CONTACTED",
  "FOLLOW_UP",
  "INTERESTED",
  "NOT_INTERESTED",
  "CONVERTED",
  "INVALID",
];

type SortKey = "business_name" | "discovered_at" | "lead_priority";

type AddStatusResponse = {
  status: string;
  statuses: string[];
};

export default function Leads() {
  const queryClient = useQueryClient();

  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [mainCategory, setMainCategory] = useState("");
  const [subcategory, setSubcategory] = useState("");
  const [city, setCity] = useState("");
  const [priority, setPriority] = useState("");
  const [status, setStatus] = useState("");
  const [sortBy, setSortBy] = useState<SortKey>("discovered_at");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Lead | null>(null);

  // Custom status input
  const [newStatus, setNewStatus] = useState("");

  const debouncedSearch = useDebounced(search, 400);
  const catalog = useCategories();

  // Load only the custom statuses belonging to the logged-in user.
  const customStatusesQuery = useQuery({
    queryKey: ["my-lead-statuses"],
    queryFn: () => api<string[]>("listMyLeadStatuses"),
  });

  const customStatuses = customStatusesQuery.data ?? [];

  // Combine default statuses and this user's custom statuses.
  const availableStatuses = Array.from(
    new Set([...DEFAULT_LEAD_STATUSES, ...customStatuses])
  );

  // Add a new custom status for the logged-in user.
  const addStatus = useMutation({
    mutationFn: () =>
      api<AddStatusResponse>("addMyLeadStatus", {
        status: newStatus.trim(),
      }),

    onSuccess: (result) => {
      setNewStatus("");

      void queryClient.invalidateQueries({
        queryKey: ["my-lead-statuses"],
      });

      toast.success(
        `${humanize(result.status)} added to your custom statuses.`
      );
    },

    onError: showError,
  });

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

  // Include statuses already assigned to leads on the current page.
  // This lets users see shared statuses created by other users.
  const assignedStatuses = (q.data?.items ?? [])
    .map((lead) => lead.lead_status)
    .filter(Boolean);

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

  const onSaved = (lead: Lead) => {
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

    void queryClient.invalidateQueries({ queryKey: ["leads"] });
    void queryClient.invalidateQueries({ queryKey: ["overview"] });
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
      className="inline-flex items-center gap-1 font-medium hover:text-slate-900"
    >
      {children}

      {sortBy !== k ? (
        <ArrowUpDown className="h-3.5 w-3.5 text-slate-300" />
      ) : sortDir === "asc" ? (
        <ArrowUp className="h-3.5 w-3.5" />
      ) : (
        <ArrowDown className="h-3.5 w-3.5" />
      )}
    </button>
  );

  return (
    <>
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

      {/* CUSTOM LEAD STATUS MANAGEMENT */}
      <Card className="mb-4">
        <div className="space-y-4">
          <div>
            <h3 className="font-semibold text-slate-900">
              Custom Lead Statuses
            </h3>

            <p className="mt-1 text-sm text-slate-500">
              Create your own lead statuses. Only you will see these
              as available options. Existing assigned statuses remain
              visible to everyone.
            </p>
          </div>

          <form
            className="flex flex-col gap-2 sm:flex-row"
            onSubmit={(e) => {
              e.preventDefault();

              if (!newStatus.trim() || addStatus.isPending) return;

              addStatus.mutate();
            }}
          >
            <div className="flex-1">
              <Input
                value={newStatus}
                onChange={(e) => setNewStatus(e.target.value)}
                placeholder="Example: Meeting Scheduled"
                aria-label="New custom lead status"
                maxLength={40}
              />
            </div>

            <Button
              type="submit"
              variant="primary"
              loading={addStatus.isPending}
              disabled={!newStatus.trim() || addStatus.isPending}
              icon={<Plus className="h-4 w-4" />}
            >
              Add Status
            </Button>
          </form>

          <div>
            <p className="mb-2 text-xs font-medium uppercase tracking-wide text-slate-500">
              Your custom statuses
            </p>

            {customStatusesQuery.isPending ? (
              <p className="text-sm text-slate-400">
                Loading your statuses...
              </p>
            ) : customStatusesQuery.isError ? (
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm text-red-600">
                  Could not load your custom statuses.
                </p>
                <Button
                  variant="secondary"
                  onClick={() => customStatusesQuery.refetch()}
                >
                  Retry
                </Button>
              </div>
            ) : customStatuses.length === 0 ? (
              <p className="text-sm text-slate-400">
                You haven't added any custom statuses yet.
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {customStatuses.map((s) => (
                  <span
                    key={s}
                    className="rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 text-xs font-medium text-indigo-700"
                  >
                    {humanize(s)}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      </Card>

      {/* LEAD FILTERS */}
      <Card className="mb-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 2xl:grid-cols-[2fr_1fr_1fr_1fr_1fr_1fr_1fr_auto]">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />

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
            <option value="">All main categories</option>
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
            <option value="">All subcategories</option>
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
            <option value="">Any search category</option>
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
            <option value="">All cities</option>
            {facets?.cities.map((c) => (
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
            <option value="">All priorities</option>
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
            <option value="">All statuses</option>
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
      </Card>

      {/* LEADS TABLE */}
      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        {q.isPending ? (
          <TableSkeleton />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : q.data.items.length === 0 ? (
          <EmptyState
            title={
              hasFilters
                ? "No leads match these filters"
                : "No qualified leads yet"
            }
            message={
              hasFilters
                ? "Try clearing the filters."
                : "Leads appear here after the automation finds businesses with no website."
            }
            action={
              hasFilters ? (
                <Button onClick={clearFilters}>Clear filters</Button>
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
                <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-4 py-3">
                      <SortHeader k="business_name">
                        Business name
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

                    <th className="px-4 py-3">
                      <SortHeader k="discovered_at">
                        Discovered
                      </SortHeader>
                    </th>
                  </tr>
                </thead>

                <tbody className="divide-y divide-slate-100">
                  {q.data.items.map((lead) => (
                    <tr
                      key={lead.business_id}
                      onClick={() => setSelected(lead)}
                      className="cursor-pointer hover:bg-indigo-50/40"
                    >
                      <td className="max-w-64 truncate px-4 py-3 font-medium text-slate-900">
                        {lead.business_name}
                      </td>

                      <td className="max-w-48 px-4 py-3 text-slate-600">
                        <div className="truncate">
                          {lead.subcategory || lead.category || "—"}
                        </div>

                        {lead.main_category && (
                          <div className="truncate text-xs text-slate-400">
                            {lead.main_category}
                          </div>
                        )}
                      </td>

                      <td className="px-4 py-3 text-slate-600">
                        {lead.city || "—"}
                      </td>

                      <td className="px-4 py-3 text-slate-600">
                        {lead.phone ? (
                          splitPhones(lead.phone).map((n) => (
                            <div key={n} className="whitespace-nowrap">
                              {n}
                            </div>
                          ))
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>

                      <td className="px-4 py-3">
                        <PriorityBadge value={lead.lead_priority} />
                      </td>

                      <td className="px-4 py-3">
                        <StatusBadge value={lead.lead_status} />
                      </td>

                      <td className="whitespace-nowrap px-4 py-3 text-slate-500">
                        {formatDate(lead.discovered_at)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile cards */}
            <ul className="divide-y divide-slate-100 md:hidden">
              {q.data.items.map((lead) => (
                <li key={lead.business_id}>
                  <button
                    onClick={() => setSelected(lead)}
                    className="w-full px-4 py-3 text-left hover:bg-slate-50"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-medium text-slate-900">
                        {lead.business_name}
                      </span>

                      <PriorityBadge value={lead.lead_priority} />
                    </div>

                    <div className="mt-1 text-xs text-slate-500">
                      {[lead.subcategory || lead.category, lead.city]
                        .filter(Boolean)
                        .join(" · ")}
                    </div>

                    <div className="mt-2 flex items-center justify-between text-xs">
                      <span className="text-slate-600">
                        {lead.phone || "No phone yet"}
                      </span>

                      <StatusBadge value={lead.lead_status} />
                    </div>
                  </button>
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

      <LeadDrawer
        lead={selected}
        statuses={Array.from(
          new Set([
            ...availableStatuses,
            ...(selected?.lead_status ? [selected.lead_status] : []),
          ])
        )}
        onClose={() => setSelected(null)}
        onSaved={onSaved}
      />
    </>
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
      <dt className="text-slate-500">{label}</dt>

      <dd className="col-span-2 break-words text-slate-800">
        {children || <span className="text-slate-400">—</span>}
      </dd>
    </div>
  );
}

function LeadDrawer({
  lead,
  statuses,
  onClose,
  onSaved,
}: {
  lead: Lead | null;
  statuses: string[];
  onClose: () => void;
  onSaved: (lead: Lead) => void;
}) {
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [leadStatus, setLeadStatus] = useState("");

  useEffect(() => {
    if (!lead) return;

    setPhone(lead.phone);
    setEmail(lead.email);
    setLeadStatus(lead.lead_status || "NEW");
  }, [lead]);

  const save = useMutation({
    mutationFn: () =>
      api<Lead>("updateLead", {
        business_id: lead!.business_id,
        phone: phone.trim(),
        email: email.trim(),
        lead_status: leadStatus,
      }),

    onSuccess: (updated) => {
      toast.success(
        `Saved. Priority is now ${humanize(updated.lead_priority) || "unchanged"}.`
      );

      onSaved(updated);
    },

    onError: showError,
  });

  if (!lead) return null;

  const dirty =
    phone.trim() !== lead.phone ||
    email.trim() !== lead.email ||
    leadStatus !== (lead.lead_status || "NEW");

  const findUrl = safeUrl(lead.find_contact_url);
  const osmUrl = safeUrl(lead.source_url);
  const socials = splitLinks(lead.social_links);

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
          <div className="truncate">{lead.business_name}</div>

          <div className="mt-0.5 text-xs font-normal text-slate-500">
            {lead.category}
          </div>
        </div>
      }
    >
      <div className="space-y-6 p-5">
        <div className="flex items-center gap-2">
          <PriorityBadge value={lead.lead_priority} />
          <StatusBadge value={lead.lead_status} />
        </div>

        {findUrl && (
          <div
            className={
              lead.phone
                ? ""
                : "rounded-xl border border-indigo-200 bg-indigo-50 p-4"
            }
          >
            <ButtonLink
              href={findUrl}
              variant={lead.phone ? "secondary" : "primary"}
              className="w-full"
              icon={<MapPin className="h-4 w-4" />}
            >
              Find contact on Google Maps
            </ButtonLink>

            {!lead.phone && (
              <p className="mt-2 text-xs text-indigo-800">
                Open Google Maps, then type the phone number below.
              </p>
            )}
          </div>
        )}

        {/* EDIT LEAD */}
        <form
          className="space-y-4 rounded-xl border border-slate-200 p-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (dirty) save.mutate();
          }}
        >
          <Field
            label="Phone"
            hint="Several numbers? Separate them with commas. Any country or area code works."
          >
            {(id) => (
              <Input
                id={id}
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="9082937498, 04842345678"
              />
            )}
          </Field>

          <Field label="Email">
            {(id) => (
              <Input
                id={id}
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@example.com"
              />
            )}
          </Field>

          <Field label="Lead status">
            {(id) => (
              <Select
                id={id}
                value={leadStatus}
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

          <Button
            type="submit"
            variant="primary"
            className="w-full"
            loading={save.isPending}
            disabled={!dirty}
          >
            Save
          </Button>
        </form>

        {/* LEAD DETAILS */}
        <dl className="divide-y divide-slate-100">
          <Detail label="Phone">
            {lead.phone && (
              <ul className="space-y-1">
                {splitPhones(lead.phone).map((n) => {
                  const wa = waMeLink(n, lead.country);

                  return (
                    <li
                      key={n}
                      className="flex flex-wrap items-center gap-x-3 gap-y-1"
                    >
                      <a
                        href={`tel:${n.replace(/[^\d+]/g, "")}`}
                        className="inline-flex items-center gap-1 text-indigo-600 hover:underline"
                      >
                        <Phone className="h-3.5 w-3.5" />
                        {n}
                      </a>

                      {wa && (
                        <a
                          href={wa}
                          target="_blank"
                          rel="noopener noreferrer"
                          title="Opens WhatsApp on your phone or computer, from your own account"
                          className="inline-flex items-center gap-1 text-xs text-emerald-700 hover:underline"
                        >
                          <MessageCircle className="h-3.5 w-3.5" />
                          WhatsApp
                        </a>
                      )}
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
                className="text-indigo-600 hover:underline"
              >
                {lead.email}
              </a>
            )}
          </Detail>

          <Detail label="Address">{address}</Detail>
          <Detail label="Country">{lead.country}</Detail>
          <Detail label="Website status">{humanize(lead.website_status)}</Detail>
          <Detail label="Main category">{lead.main_category}</Detail>
          <Detail label="Subcategory">{lead.subcategory}</Detail>
          <Detail label="Searched in">{lead.search_location}</Detail>

          <Detail label="Coordinates">
            {lead.latitude !== undefined &&
              lead.latitude !== "" &&
              lead.longitude !== undefined &&
              lead.longitude !== ""
              ? `${lead.latitude}, ${lead.longitude}`
              : ""}
          </Detail>

          <Detail label="Last verified">
            {lead.last_verified ? formatDate(lead.last_verified) : ""}
          </Detail>

          <Detail label="Social links">
            {socials.length > 0 && (
              <ul className="space-y-1">
                {socials.map((u) => (
                  <li key={u}>
                    <ExtLink href={u} className="break-all">
                      {u}
                    </ExtLink>
                  </li>
                ))}
              </ul>
            )}
          </Detail>

          <Detail label="Verification notes">
            <span className="whitespace-pre-wrap text-slate-600">
              {lead.verification_notes}
            </span>
          </Detail>

          <Detail label="Discovery source">{lead.source}</Detail>
          <Detail label="Discovered">{formatDate(lead.discovered_at)}</Detail>
          <Detail label="Last updated">{formatDate(lead.last_updated)}</Detail>

          <Detail label="ID">
            <span className="font-mono text-xs text-slate-500">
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
      </div>
    </Drawer>
  );
}