import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import { useParentOverview, when, type ActivityItem } from "../lib/parent";
import { Dialog, ErrorState, Pagination, Select, Skeleton } from "./ui";

/** The parent's log: changes made in every company, newest first. Opened from the administrator's menu. */
export default function ActivityLog({ onClose }: { onClose: () => void }) {
  const [page, setPage] = useState(1);
  const [company, setCompany] = useState("");
  const companies = useParentOverview().data?.companies ?? [];
  const q = useQuery({
    queryKey: ["parent", "activities", company, page], placeholderData: keepPreviousData,
    queryFn: () => api<{ total: number; page: number; pageSize: number; items: ActivityItem[] }>("listActivities", { target_company_id: company || undefined, page }),
  });
  return (
    <Dialog open onClose={onClose} premium title="Logs" description={<span className="text-white/65">Changes made in every company, newest first.</span>}>
      <div className="card-dark space-y-2">
        <Select aria-label="Company" value={company} onChange={e => { setCompany(e.target.value); setPage(1); }}>
          <option value="">All Companies</option>
          {companies.map(c => <option key={c.company_id} value={c.company_id}>{c.display_name}</option>)}
        </Select>
        {q.error ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : !q.data ? <Skeleton className="h-40" />
          : !q.data.items.length ? <p className="py-8 text-center text-sm text-white/55">Nothing recorded yet.</p> : (
          <ul className="divide-y divide-white/10 text-sm">
            {q.data.items.map(a => (
              <li key={a.activity_id} className="py-2">
                <p className="text-white/90">{a.description}</p>
                <p className="text-xs text-white/55">{a.user_name || a.user_email}{a.company_name ? ` · ${a.company_name}` : ""} · {when(a.timestamp)}</p>
              </li>
            ))}
          </ul>
        )}
        {q.data && q.data.total > q.data.pageSize && <Pagination page={q.data.page} pageSize={q.data.pageSize} total={q.data.total} onPage={setPage} />}
      </div>
    </Dialog>
  );
}
