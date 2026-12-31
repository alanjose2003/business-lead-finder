import { useEffect, useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Ban, CheckCircle2, ExternalLink, Globe, Info, MapPin, Search, Trash2, X } from "lucide-react";
import { api } from "../lib/api";
import type { ListParams, OverviewFilters, Paged, ReviewItem, UpdateReviewResult } from "../lib/types";
import { formatDate, humanize, safeUrl, googleSearchUrl } from "../lib/format";
import { useDebounced } from "../lib/hooks";
import {
  Button, ButtonLink, Card, Dialog, EmptyState, ErrorState, ExtLink, Field, Input, PageHeader, Pagination, Select,
  StatusBadge, TableSkeleton, showError,
} from "../components/ui";
import ExportButton from "../components/ExportButton";
import { dropRows, reloadWhenIdle } from "../lib/optimistic";
import { useDeleteBusinesses } from "../components/DeleteBusinesses";

const PAGE_SIZE = 25;
const DEFAULT_REVIEW_STATUSES = ["PENDING", "CONFIRMED_NO_WEBSITE", "HAS_WEBSITE", "DISCARDED"];

type Decision = "CONFIRMED_NO_WEBSITE" | "HAS_WEBSITE" | "DISCARDED" | "PENDING";

type ReviewProps = {
  /** Shown inside an Overview popup: no page title, compact header. */
  embedded?: boolean;
  /** Starting filter values (the user can still change them). */
  initial?: Partial<Pick<OverviewFilters, "city">>;
  /** Fixed extra filters from the Overview (not shown as inputs here). */
  scope?: Pick<ListParams, "main_category" | "subcategory" | "website" | "discovered_by">;
};

export default function Review({ embedded = false, initial, scope }: ReviewProps = {}) {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [city, setCity] = useState(initial?.city ?? "");
  const [reviewStatus, setReviewStatus] = useState("PENDING");
  const [page, setPage] = useState(1);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [websiteFor, setWebsiteFor] = useState<ReviewItem | null>(null);
  const [websiteUrl, setWebsiteUrl] = useState("");
  const debouncedSearch = useDebounced(search, 400);

  useEffect(() => { setPage(1); }, [debouncedSearch, category, city, reviewStatus]);

  const params: ListParams = {
    search: debouncedSearch.trim(), category, city, review_status: reviewStatus, ...scope,
    sortBy: "discovered_at", sortDir: "desc", page, pageSize: PAGE_SIZE,
  };

  const q = useQuery({
    queryKey: ["review", params],
    queryFn: () => api<Paged<ReviewItem>>("listReview", params),
    placeholderData: keepPreviousData,
  });

  // The businesses whose decision the server has not answered yet.
  const [saving, setSaving] = useState<string[]>([]);
  const decide = useMutation({
    mutationKey: ["decide-review"],
    mutationFn: (v: { item: ReviewItem; status: Decision; website_url?: string }) =>
      api<UpdateReviewResult>("updateReview", { business_id: v.item.business_id, review_status: v.status, website_url: v.website_url }),
    onSuccess: (r, v) => {
      if (r.moved_to) toast.success("Moved to Qualified Leads");
      else if (v.status === "HAS_WEBSITE") toast.success("Marked as having a website");
      else if (v.status === "DISCARDED") toast.success("Discarded");
      else toast.success("Saved");
      if (r.moved_to) void queryClient.invalidateQueries({ queryKey: ["leads"] });
    },
    onMutate: async (v) => {
      setSaving((s) => [...s, v.item.business_id]);
      setWebsiteFor(null);
      // The row leaves a list that no longer matches it at once.
      return { undo: reviewStatus && reviewStatus !== v.status ? await dropRows(queryClient, [["review", params]], [v.item.business_id]) : undefined };
    },
    onError: (e, _v, context) => { context?.undo?.(); showError(e); },
    onSettled: (_r, _e, v) => {
      setSaving((s) => s.filter((id) => id !== v.item.business_id));
      reloadWhenIdle(queryClient, ["decide-review"], [["review"], ["websites"], ["overview"]]);
    },
  });

  const del = useDeleteBusinesses(q.data?.items ?? [], () => setPage(1));
  const facets = q.data?.facets;
  const hasFilters = Boolean(search || category || city || reviewStatus !== "PENDING");
  const clearFilters = () => { setSearch(""); setCategory(""); setCity(""); setReviewStatus("PENDING"); };

  const Actions = ({ item }: { item: ReviewItem }) => {
    const busy = saving.includes(item.business_id);
    const findUrl = safeUrl(item.find_contact_url);
    const siteUrl = safeUrl(item.website_url);
    return (
      <div className="flex flex-wrap gap-2">
        <ButtonLink href={googleSearchUrl(item.business_name, item.city, item.state)} size="sm" variant="secondary" icon={<Search className="h-3.5 w-3.5" />}>Search on Google</ButtonLink>
        {findUrl && <ButtonLink href={findUrl} size="sm" className="!border-gold-500 !bg-gold-400 !text-forest-950 font-semibold hover:!bg-gold-200" icon={<MapPin className="h-3.5 w-3.5" />}>Find Contact</ButtonLink>}
        {siteUrl && <ButtonLink href={siteUrl} size="sm" className="!border-gold-400 !bg-forest-900 !text-gold-200 hover:!bg-forest-800 [&_svg]:!text-gold-400" icon={<ExternalLink className="h-3.5 w-3.5" />}>Open Website</ButtonLink>}
        {item.review_status !== "CONFIRMED_NO_WEBSITE" && (
          <Button size="sm" variant="success" disabled={busy}
            icon={<CheckCircle2 className="h-3.5 w-3.5" />} onClick={() => decide.mutate({ item, status: "CONFIRMED_NO_WEBSITE" })}>
            No Website → Make Lead
          </Button>
        )}
        <Button size="sm" disabled={busy} icon={<Globe className="h-3.5 w-3.5" />}
          onClick={() => { setWebsiteFor(item); setWebsiteUrl(item.website_url || ""); }}>
          Has Website
        </Button>
        {item.review_status !== "DISCARDED" && (
          <Button size="sm" variant="ghost" disabled={busy}
            icon={<Ban className="h-3.5 w-3.5" />} onClick={() => decide.mutate({ item, status: "DISCARDED" })}>
            Discard
          </Button>
        )}
        {del.canDelete && (
          <Button size="sm" variant="ghost" disabled={busy} icon={<Trash2 className="h-3.5 w-3.5" />} onClick={() => del.ask(item)}>
            Delete
          </Button>
        )}
      </div>
    );
  };

  const Notes = ({ item }: { item: ReviewItem }) => {
    if (!item.verification_notes) return <span className="text-ink-400">—</span>;
    const open = expanded === item.business_id;
    return (
      <button
        onClick={() => setExpanded(open ? null : item.business_id)}
        title={open ? undefined : item.verification_notes}
        className={open ? "whitespace-pre-wrap text-left text-ink-600" : "line-clamp-2 text-left text-ink-600"}
      >
        {item.verification_notes}
      </button>
    );
  };

  return (
    <>
      {embedded ? (
        // Popup: search only; the Overview filters are applied through initial/scope.
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-ink-600" aria-live="polite">
            {q.data ? (
              <><span className="font-semibold text-ink-900">{q.data.total.toLocaleString()}</span> matching business{q.data.total === 1 ? "" : "es"}</>
            ) : "Loading businesses…"}
          </p>
          <div className="relative w-full sm:w-72">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
            <Input
              className="pl-9"
              placeholder="Search by business name…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Search review items"
            />
          </div>
        </div>
      ) : (
        <PageHeader title="Review Required" description="Businesses that need a quick human check before they become leads." />
      )}

      <div className="card-dark relative overflow-hidden rounded-card border border-forest-700/60 bg-gradient-to-br from-forest-950 via-forest-900 to-forest-800 text-white shadow-card mb-4 flex gap-3 p-4 text-sm">
        <Info className="mt-0.5 h-4 w-4 shrink-0" />
        <p>
          These businesses could not be verified automatically. Check them and decide.
          Use <b>Find Contact</b> to look them up on Google Maps; if they have no website of their own, press <b>No Website → Make Lead</b>.
        </p>
      </div>

      {!embedded && <Card className="mb-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_1fr_auto]">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
            <Input className="pl-9" placeholder="Search name, phone, address…" value={search} onChange={e => setSearch(e.target.value)} aria-label="Search" />
          </div>
          <Select value={reviewStatus} onChange={e => setReviewStatus(e.target.value)} aria-label="Review status">
            <option value="">All Review Statuses</option>
            {(facets?.review_statuses ?? DEFAULT_REVIEW_STATUSES).map(s => <option key={s} value={s}>{humanize(s)}</option>)}
          </Select>
          <Select value={category} onChange={e => setCategory(e.target.value)} aria-label="Category">
            <option value="">All Categories</option>
            {facets?.categories.map(c => <option key={c} value={c}>{c}</option>)}
          </Select>
          <Select value={city} onChange={e => setCity(e.target.value)} aria-label="City">
            <option value="">All Cities</option>
            {facets?.cities.map(c => <option key={c} value={c}>{c}</option>)}
          </Select>
          <Button variant="ghost" onClick={clearFilters} disabled={!hasFilters} icon={<X className="h-4 w-4" />}>Reset</Button>
        </div>
      </Card>}

      <div className="mb-3 flex justify-end">
        <ExportButton<ReviewItem> action="listReview" params={params} name="review-required" disabled={!q.data?.total}
          columns={["business_name", "category", "phone", "email", "address", "city", "state", "website_url", "review_status", "verification_notes", "source", "find_contact_url", "discovered_at"]} />
      </div>

      {del.bar}
      {del.dialog}
      <section className="card-dark relative overflow-hidden rounded-card border border-forest-700/60 bg-gradient-to-br from-forest-950 via-forest-900 to-forest-800 text-white shadow-card">
        {q.isPending ? <TableSkeleton /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : q.data.items.length === 0 ? (
          <EmptyState
            icon={<CheckCircle2 className="h-6 w-6" />}
            title={reviewStatus === "PENDING" && !search && !category && !city ? "Nothing to Review" : "No Businesses Match These Filters"}
            message={reviewStatus === "PENDING" ? "All caught up. New uncertain businesses will appear here after each run." : undefined}
          />
        ) : (
          <div className={q.isPlaceholderData ? "opacity-60 transition-opacity" : "transition-opacity"}>
            <div className="hidden overflow-x-auto lg:block">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-ink-200 bg-ink-50 text-[12px] font-semibold text-ink-500">
                  <tr>
                    <th className="px-4 py-3 font-medium"><span className="flex items-center gap-2">{del.pageBox}Business</span></th>
                    <th className="px-4 py-3 font-medium">Website</th>
                    <th className="w-1/3 px-4 py-3 font-medium">Why It Needs Review</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-ink-100">
                  {q.data.items.map(item => (
                    <tr key={item.business_id} className="align-top">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2 font-medium text-ink-900">{del.box(item)}{item.business_name}</div>
                        <div className="text-xs text-ink-500">{[item.category, item.city].filter(Boolean).join(" · ")}</div>
                        {item.phone && <div className="mt-0.5 text-xs text-ink-600">{item.phone}</div>}
                        {item.email && <div className="text-xs text-ink-600">{item.email}</div>}
                        <div className="mt-3"><Actions item={item} /></div>
                      </td>
                      <td className="max-w-56 break-all px-4 py-3">
                        {item.website_url ? <ExtLink href={safeUrl(item.website_url)}>{item.website_url}</ExtLink> : <span className="text-ink-400">—</span>}
                      </td>
                      <td className="px-4 py-3"><Notes item={item} /></td>
                      <td className="px-4 py-3">
                        <StatusBadge value={item.review_status} />
                        <div className="mt-1 text-xs text-ink-400">{formatDate(item.discovered_at)}</div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <ul className="divide-y divide-ink-100 lg:hidden">
              {q.data.items.map(item => (
                <li key={item.business_id} className="space-y-2 px-4 py-4">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2 font-medium text-ink-900">{del.box(item)}{item.business_name}</div>
                      <div className="text-xs text-ink-500">{[item.category, item.city].filter(Boolean).join(" · ")}</div>
                      {(item.phone || item.email) && (
                        <div className="text-xs text-ink-600">{[item.phone, item.email].filter(Boolean).join(" · ")}</div>
                      )}
                    </div>
                    <StatusBadge value={item.review_status} />
                  </div>
                  {item.website_url && <div className="break-all text-sm"><ExtLink href={safeUrl(item.website_url)}>{item.website_url}</ExtLink></div>}
                  <div className="text-sm"><Notes item={item} /></div>
                  <Actions item={item} />
                </li>
              ))}
            </ul>

            <Pagination page={q.data.page} pageSize={q.data.pageSize} total={q.data.total} onPage={setPage} />
          </div>
        )}
      </section>

      <Dialog
        open={websiteFor !== null}
        onClose={() => setWebsiteFor(null)}
        title="Business Has a Website"
        size="sm"
        footer={<>
          <Button onClick={() => setWebsiteFor(null)}>Cancel</Button>
          <Button variant="primary"
            onClick={() => websiteFor && decide.mutate({ item: websiteFor, status: "HAS_WEBSITE", website_url: websiteUrl.trim() || undefined })}>
            Save
          </Button>
        </>}
      >
        <p className="mb-4 text-sm text-ink-600">
          <b>{websiteFor?.business_name}</b> will not become a lead. Add its website address if you know it (optional).
        </p>
        <Field label="Website URL">{id => <Input id={id} value={websiteUrl} onChange={e => setWebsiteUrl(e.target.value)} placeholder="https://example.com" autoFocus />}</Field>
      </Dialog>
    </>
  );
}
