import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { formatDate, formatNumber } from "../lib/format";
import type { ExecutionLog } from "../lib/types";
import { Badge, Dialog, ErrorState, ExecutionBadge, Skeleton } from "./ui";

/** Every search run with its status, newest first. Opened from the account menu. */
export default function RunStatus({ onClose }: { onClose: () => void }) {
  const { isAdmin } = useAuth();
  const q = useQuery({
    queryKey: ["executions"],
    queryFn: () => api<ExecutionLog[]>("listExecutions", { limit: 100 }),
    staleTime: 0,
    // while a run is working, its status is followed
    refetchInterval: (query) => (query.state.data?.[0]?.execution_status === "RUNNING" ? 5_000 : false),
  });
  return (
    <Dialog open onClose={onClose} title="Run Status" description="The status of every run, newest first.">
      <div className="card-dark rounded-card border border-forest-700/60 bg-gradient-to-br from-forest-950 via-forest-900 to-forest-800 p-3 text-white">
        {q.isError && !q.data ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : !q.data ? <Skeleton className="h-40" />
          : !q.data.length ? <p className="py-8 text-center text-sm text-white/55">No runs yet.</p> : (
          <ol className="space-y-2">
            {q.data.map((e, i) => (
              <li key={e.execution_id} className="rounded-control border border-white/10 bg-white/5 px-3 py-2">
                <div className="flex flex-wrap items-center gap-2">
                  <ExecutionBadge value={e.execution_status} />
                  <span className="text-[13px] font-semibold text-white">{formatDate(e.execution_start)}</span>
                  {i === 0 && <Badge tone="indigo">Latest</Badge>}
                </div>
                <p className="mt-1 break-words text-[13px] text-white/80">{[e.category, e.location].filter(Boolean).join(" · ") || "—"}{isAdmin && e.run_by_name ? ` · ${e.run_by_name}` : ""}</p>
                <p className="tabular mt-0.5 text-xs text-white/55">
                  {formatNumber(e.total_processed)} processed · {formatNumber(e.new_leads_inserted)} new leads · {formatNumber(e.review_required)} to review · {formatNumber(e.duplicates_skipped)} duplicates · {formatNumber(e.failed_records)} failed
                </p>
                {e.error_message && <p className="mt-1 break-words text-xs text-warning-300">{e.error_message}</p>}
              </li>
            ))}
          </ol>
        )}
      </div>
    </Dialog>
  );
}
