import { Fragment, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ChevronDown, ChevronRight, RefreshCw, Trash2 } from "lucide-react";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import type { ExecutionLog } from "../lib/types";
import { formatDate, formatNumber } from "../lib/format";
import { Button, ConfirmDialog, EmptyState, ErrorState, ExecutionBadge, PageHeader, TableSkeleton, showError } from "../components/ui";

const NUMBER_COLUMNS: [keyof ExecutionLog, string][] = [
  ["total_processed", "Processed"],
  ["new_leads_inserted", "New leads"],
  ["review_required", "Review"],
  ["websites_found", "Websites"],
  ["duplicates_skipped", "Duplicates"],
  ["failed_records", "Failed"],
];

export default function Executions() {
  const { can } = useAuth();
  const [open, setOpen] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const queryClient = useQueryClient();
  const q = useQuery({
    queryKey: ["executions"],
    queryFn: () => api<ExecutionLog[]>("listExecutions", { limit: 100 }),
    refetchInterval: (query) => (query.state.data?.some(e => e.execution_status === "RUNNING") ? 30_000 : false),
  });

  const clear = useMutation({
    mutationFn: () => api<{ deleted: number; kept: number }>("clearExecutions"),
    onSuccess: (r) => {
      setConfirming(false);
      setOpen(null);
      toast.success(r.deleted === 1 ? "1 run cleared from the history" : `${r.deleted} runs cleared from the history`);
      if (r.kept) toast.info("The paused run was kept so it can finish.");
      void queryClient.invalidateQueries({ queryKey: ["executions"] });
      void queryClient.invalidateQueries({ queryKey: ["overview"] }); // run statistics and latest run
    },
    onError: showError,
  });
  const hasRows = (q.data?.length ?? 0) > 0;

  return (
    <>
      <PageHeader
        dark
        title="Execution History"
        description="Every automatic or manual run, newest first. Click a run to see its details."
        actions={<>
          <Button onClick={() => q.refetch()} loading={q.isFetching} icon={<RefreshCw className="h-4 w-4" />}>Refresh</Button>
          {can("MANAGE_GLOBAL_SETTINGS") && (
            <Button
              onClick={() => setConfirming(true)}
              disabled={!hasRows || clear.isPending}
              icon={<Trash2 className="h-4 w-4" />}
              variant="danger-outline"
            >
              Clear
            </Button>
          )}
        </>}
      />
      <ConfirmDialog
        open={confirming}
        onClose={() => setConfirming(false)}
        onConfirm={() => clear.mutate()}
        loading={clear.isPending}
        danger
        title="Clear execution history?"
        confirmLabel="Clear history"
        message={<>
          All run records in the Execution Logs sheet will be deleted, and the Overview run statistics start again from zero.
          Leads, review items, searches and settings are <b>not</b> changed. This cannot be undone.
        </>}
      />
      <section className="card-dark relative overflow-hidden rounded-card border border-forest-700/60 bg-gradient-to-br from-forest-950 via-forest-900 to-forest-800 text-white shadow-card">
        {q.isPending ? <TableSkeleton /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : q.data.length === 0 ? (
          <EmptyState title="No runs yet" message="Runs appear here once automation is on or you press Run now." />
        ) : (
          <>
            <div className="hidden overflow-x-auto lg:block">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-ink-200 bg-ink-50 text-[11px] font-semibold uppercase tracking-[0.06em] text-ink-500">
                  <tr>
                    <th className="w-8 px-2 py-3" />
                    <th className="px-3 py-3 font-medium">Started</th>
                    <th className="px-3 py-3 font-medium">Ended</th>
                    <th className="px-3 py-3 font-medium">Run by</th>
                    <th className="px-3 py-3 font-medium">Category</th>
                    <th className="px-3 py-3 font-medium">Location</th>
                    {NUMBER_COLUMNS.map(([, label]) => <th key={label} className="px-3 py-3 text-right font-medium">{label}</th>)}
                    <th className="px-3 py-3 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-ink-100">
                  {q.data.map(e => {
                    const isOpen = open === e.execution_id;
                    return (
                      <Fragment key={e.execution_id}>
                        <tr onClick={() => setOpen(isOpen ? null : e.execution_id)} className="cursor-pointer hover:bg-ink-50">
                          <td className="px-2 py-3 text-ink-400">{isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}</td>
                          <td className="whitespace-nowrap px-3 py-3 text-ink-700">{formatDate(e.execution_start)}</td>
                          <td className="whitespace-nowrap px-3 py-3 text-ink-500">{formatDate(e.execution_end)}</td>
                          <td className="max-w-40 truncate px-3 py-3 font-medium text-gold-200" title={e.owner_email}>{e.run_by_name || "—"}</td>
                          <td className="max-w-40 truncate px-3 py-3 text-ink-800">{e.category || "—"}</td>
                          <td className="max-w-48 truncate px-3 py-3 text-ink-600">{e.location || "—"}</td>
                          {NUMBER_COLUMNS.map(([key]) => (
                            <td key={key} className={"px-3 py-3 text-right " + (key === "failed_records" && Number(e[key]) > 0 ? "text-danger-600" : "text-ink-700")}>
                              {formatNumber(Number(e[key]))}
                            </td>
                          ))}
                          <td className="px-3 py-3"><ExecutionBadge value={e.execution_status} /></td>
                        </tr>
                        {isOpen && (
                          <tr className="bg-ink-50/70">
                            <td />
                            <td colSpan={NUMBER_COLUMNS.length + 6} className="px-3 py-3"><RunDetails e={e} /></td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <ul className="divide-y divide-ink-100 lg:hidden">
              {q.data.map(e => {
                const isOpen = open === e.execution_id;
                return (
                  <li key={e.execution_id}>
                    <button onClick={() => setOpen(isOpen ? null : e.execution_id)} className="w-full px-4 py-3 text-left hover:bg-ink-50">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="font-medium text-ink-900">{e.category || "—"}</div>
                          <div className="text-xs text-ink-500">{e.location}</div>
                        </div>
                        <ExecutionBadge value={e.execution_status} />
                      </div>
                      <div className="mt-1 text-xs text-ink-500">
                        {formatDate(e.execution_start)} · {formatNumber(e.total_processed)} processed · {formatNumber(e.new_leads_inserted)} new leads
                      </div>
                    </button>
                    {isOpen && <div className="px-4 pb-4"><RunDetails e={e} /></div>}
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </section>
    </>
  );
}

function RunDetails({ e }: { e: ExecutionLog }) {
  return (
    <div className="space-y-2 text-sm">
      <div className="grid grid-cols-2 gap-x-6 gap-y-1 sm:grid-cols-4">
        <span className="text-ink-500">Discovered</span><span>{formatNumber(e.total_discovered)}</span>
        <span className="text-ink-500">No website</span><span>{formatNumber(e.no_website_found)}</span>
        {NUMBER_COLUMNS.map(([key, label]) => (
          <Fragment key={key}><span className="text-ink-500">{label}</span><span>{formatNumber(Number(e[key]))}</span></Fragment>
        ))}
        <span className="text-ink-500">Run ID</span><span className="font-mono text-xs">{e.execution_id}</span>
        <span className="text-ink-500">Search ID</span><span className="font-mono text-xs">{e.config_id || "—"}</span>
      </div>
      {e.category_breakdown && (
        <div>
          <div className="mb-1 text-xs font-medium uppercase tracking-wide text-ink-400">Results per business type</div>
          <pre className="whitespace-pre-wrap rounded-control bg-ink-50 px-3 py-2 font-sans text-xs leading-5 text-ink-700">{e.category_breakdown}</pre>
        </div>
      )}
      {e.error_message
        ? <p className="whitespace-pre-wrap rounded-control bg-danger-50 px-3 py-2 text-danger-700">{e.error_message}</p>
        : <p className="text-ink-500">No errors.</p>}
    </div>
  );
}
