import { useEffect, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Globe, Search, Trash2 } from "lucide-react";
import { api } from "../lib/api";
import type { ListParams, Paged, WebsiteItem } from "../lib/types";
import { formatDate, safeUrl, googleSearchUrl } from "../lib/format";
import { useDebounced } from "../lib/hooks";
import { Button, EmptyState, ErrorState, ExtLink, Input, Pagination, StatusBadge, TableSkeleton } from "./ui";
import ExportButton from "./ExportButton";
import { useDeleteBusinesses } from "./DeleteBusinesses";

const PAGE_SIZE = 25;

/**
 * Businesses found to have a website (the With Websites popup). Those saved by
 * older searches have only name and website: category and location then come
 * from the search that found them.
 */
export default function WebsitesList({ scope }: { scope: Pick<ListParams, "main_category" | "subcategory" | "city" | "website"> }) {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const debouncedSearch = useDebounced(search, 400);
  useEffect(() => { setPage(1); }, [debouncedSearch]);

  const params: ListParams = {
    ...scope, search: debouncedSearch.trim(), sortBy: "discovered_at", sortDir: "desc", page, pageSize: PAGE_SIZE,
  };
  const q = useQuery({
    queryKey: ["websites", params],
    queryFn: () => api<Paged<WebsiteItem>>("listWebsites", params),
    placeholderData: keepPreviousData,
  });

  const del = useDeleteBusinesses(q.data?.items ?? [], () => setPage(1));
  const remove = (w: WebsiteItem) => del.canDelete && (
    <Button size="sm" variant="ghost" icon={<Trash2 className="h-3.5 w-3.5" />} onClick={() => del.ask(w)}>Delete</Button>
  );
  const category = (w: WebsiteItem) =>
    [w.main_category, w.subcategory].filter(Boolean).join(" › ") || w.category || "—";
  const location = (w: WebsiteItem) =>
    [w.city, w.state].filter(Boolean).join(", ") || w.search_location || "—";
  const status = (w: WebsiteItem) =>
    w.review_status ? <StatusBadge value={w.review_status} /> : <span className="text-xs text-ink-500">Found Automatically</span>;
  const dash = <span className="text-ink-400">—</span>;
  const google = (w: WebsiteItem) => (
    <ExtLink href={googleSearchUrl(w.business_name, w.city || w.search_location, w.state)}>Search on Google</ExtLink>
  );

  return (
    <>
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-ink-600" aria-live="polite">
          {q.data ? (
            <><span className="font-semibold text-ink-900">{q.data.total.toLocaleString()}</span> business{q.data.total === 1 ? "" : "es"} with a website</>
          ) : "Loading businesses…"}
        </p>
        <div className="relative sm:w-80">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
          <Input className="pl-9" placeholder="Search name, website, phone…" value={search}
            onChange={(e) => setSearch(e.target.value)} aria-label="Search businesses with a website" />
        </div>
      </div>

      <div className="mb-3 flex justify-end">
        <ExportButton<WebsiteItem> action="listWebsites" params={params} name="with-websites" disabled={!q.data?.total}
          columns={["business_name", "website_url", "phone", "email", "main_category", "subcategory", "category", "city", "state", "search_location", "review_status", "discovered_at"]} />
      </div>

      {del.bar}
      {del.dialog}
      <section className="card-dark relative overflow-hidden rounded-card border border-forest-700/60 bg-gradient-to-br from-forest-950 via-forest-900 to-forest-800 text-white shadow-card">
        {q.isPending ? <TableSkeleton /> : q.isError ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : q.data.items.length === 0 ? (
          <EmptyState
            icon={<Globe className="h-6 w-6" />}
            title={search ? "No Matches" : "No Businesses with a Website"}
            message={search ? "Try a different search." : "None match the current Overview filters."}
          />
        ) : (
          <>
            <div className="hidden overflow-x-auto lg:block">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-ink-200 bg-ink-50 text-[12px] font-semibold text-ink-500">
                  <tr>
                    <th className="px-4 py-3 font-medium"><span className="flex items-center gap-2">{del.pageBox}Business</span></th>
                    <th className="px-4 py-3 font-medium">Website</th>
                    <th className="px-4 py-3 font-medium">Phone / Email</th>
                    <th className="px-4 py-3 font-medium">Location</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-ink-100">
                  {q.data.items.map((w) => (
                    <tr key={w.business_id} className="align-top">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2 font-medium text-ink-900">{del.box(w)}{w.business_name || "—"}</div>
                        <div className="text-xs text-ink-500">{category(w)}</div>
                        <div className="mt-1 text-xs">{google(w)}</div>
                      </td>
                      <td className="max-w-64 break-all px-4 py-3">
                        {w.website_url ? <ExtLink href={safeUrl(w.website_url)}>{w.website_url}</ExtLink> : dash}
                      </td>
                      <td className="px-4 py-3 text-ink-700">
                        {w.phone || w.email ? <>
                          {w.phone && <div>{w.phone}</div>}
                          {w.email && <div className="break-all text-xs text-ink-600">{w.email}</div>}
                        </> : dash}
                      </td>
                      <td className="px-4 py-3 text-ink-700">{location(w)}</td>
                      <td className="px-4 py-3">
                        {status(w)}
                        {w.discovered_at && <div className="mt-1 text-xs text-ink-400">{formatDate(w.discovered_at)}</div>}
                        <div className="mt-1">{remove(w)}</div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <ul className="divide-y divide-ink-100 lg:hidden">
              {q.data.items.map((w) => (
                <li key={w.business_id} className="space-y-1.5 px-4 py-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 font-medium text-ink-900">{del.box(w)}{w.business_name || "—"}</div>
                      <div className="text-xs text-ink-500">{category(w)} · {location(w)}</div>
                    </div>
                    {status(w)}
                  </div>
                  {w.website_url && <div className="break-all text-sm"><ExtLink href={safeUrl(w.website_url)}>{w.website_url}</ExtLink></div>}
                  {(w.phone || w.email) && (
                    <div className="break-all text-xs text-ink-600">{[w.phone, w.email].filter(Boolean).join(" · ")}</div>
                  )}
                  <div className="flex items-center justify-between gap-2 text-xs">{google(w)}{remove(w)}</div>
                </li>
              ))}
            </ul>

            <Pagination page={q.data.page} pageSize={q.data.pageSize} total={q.data.total} onPage={setPage} />
          </>
        )}
      </section>
      <p className="mt-3 text-xs text-ink-500">
        Phone and email show when the source lists them. Businesses saved by earlier searches may have only a
        name and website.
      </p>
    </>
  );
}
