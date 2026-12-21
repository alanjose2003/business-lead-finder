import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Globe, GlobeLock, RefreshCw, Search, Sparkles, XCircle } from "lucide-react";
import { toast } from "sonner";
import { SocialProfilesSection } from "../components/SocialProfilesSection";
import {
  Badge,
  Button,
  Card,
  Drawer,
  EmptyState,
  ErrorState,
  Input,
  PageHeader,
  Pagination,
  Select,
  Switch,
  TableSkeleton,
} from "../components/ui";
import { api } from "../lib/api";
import { useSettingsQuery } from "../lib/queries";
import {
  SOCIAL_PLATFORM_META,
  startBulkDiscovery,
  syncWorkerBusinessResults,
  useSocialBusinesses,
  useSocialMutations,
  useSocialOverview,
  useWorkerTasks,
} from "../lib/social";
import type { SocialBusiness } from "../lib/types";

const STATUS_BADGE: Record<string, "green" | "amber" | "red" | "blue" | "slate"> = {
  Verified: "green",
  "Needs Review": "amber",
  Failed: "red",
  Queued: "blue",
  Processing: "blue",
  "Not Found": "slate",
  Unprocessed: "slate",
};

export default function SocialDiscoveryPage() {
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [website, setWebsite] = useState("");
  const [socialStatus, setSocialStatus] = useState("");
  const [page, setPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [activeBiz, setActiveBiz] = useState<SocialBusiness | null>(null);
  const [startingBulk, setStartingBulk] = useState(false);

  const overview = useSocialOverview();
  const settings = useSettingsQuery();
  const businesses = useSocialBusinesses({ search, website, social_status: socialStatus, page, pageSize: 25 });
  const workerTasks = useWorkerTasks(true);
  const { cancelTask, invalidate } = useSocialMutations();

  // Sync completed worker tasks back into Google Sheets via Apps Script once per completion
  const syncedTasksRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const tasks = workerTasks.data?.tasks || [];
    for (const task of tasks) {
      const key = `${task.task_id}:${task.task_status}`;
      if ((task.task_status === "Completed" || task.task_status === "Failed") && !syncedTasksRef.current.has(key)) {
        syncedTasksRef.current.add(key);
        void syncWorkerBusinessResults(task, task.business_name || "").then(() => invalidate());
      }
    }
  }, [workerTasks.data, invalidate]);

  const toggleAuto = useMutation({
    mutationFn: (enabled: boolean) => api("updateSettings", { auto_social_discovery: enabled }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["settings"] });
      toast.success("Automatic social discovery preference saved");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const items = businesses.data?.items || [];
  const allVisibleSelected = items.length > 0 && items.every((b) => selectedIds.includes(b.business_id));

  const toggleAllVisible = () => {
    if (allVisibleSelected) {
      const visible = new Set(items.map((b) => b.business_id));
      setSelectedIds((prev) => prev.filter((id) => !visible.has(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...items.map((b) => b.business_id)])));
    }
  };

  const toggleOne = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const runSelected = async (force: boolean) => {
    const selected = items.filter((b) => selectedIds.includes(b.business_id));
    if (!selected.length) return;
    setStartingBulk(true);
    try {
      const res = await startBulkDiscovery(selected, force);
      invalidate();
      toast.success(
        `Queued ${res.accepted.length} business${res.accepted.length === 1 ? "" : "es"}` +
          (res.skipped.length ? ` (${res.skipped.length} skipped)` : ""),
      );
      setSelectedIds([]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not start bulk discovery");
    } finally {
      setStartingBulk(false);
    }
  };

  const stats = overview.data;
  const liveTasks = workerTasks.data?.tasks || [];
  const activeWorkerTasks = liveTasks.filter((t) => t.task_status === "Queued" || t.task_status === "Processing");

  return (
    <div className="space-y-6">
      <PageHeader
        title="Social Media Discovery"
        description="Discover and verify public Instagram, Facebook, LinkedIn, YouTube, TikTok, X, and Pinterest profiles for collected businesses."
        actions={
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2 rounded-control border border-ink-200 bg-white px-3 py-1.5 text-xs text-ink-700">
              <span>Auto-discover new leads</span>
              <Switch
                checked={Boolean(settings.data?.auto_social_discovery)}
                disabled={settings.isLoading || toggleAuto.isPending}
                onChange={(v) => toggleAuto.mutate(v)}
                label="Toggle automatic social media discovery"
              />
            </div>
            <Button
              variant="primary"
              disabled={selectedIds.length === 0}
              loading={startingBulk}
              icon={<Sparkles className="h-4 w-4" />}
              onClick={() => void runSelected(false)}
            >
              Discover Selected ({selectedIds.length})
            </Button>
            {selectedIds.length > 0 && (
              <Button
                variant="secondary"
                loading={startingBulk}
                icon={<RefreshCw className="h-4 w-4" />}
                onClick={() => void runSelected(true)}
              >
                Rediscover
              </Button>
            )}
          </div>
        }
      />

      {/* Summary Cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {[
          { label: "Processed", value: stats?.total_businesses_processed ?? 0, tone: "text-ink-800" },
          { label: "Profiles Found", value: stats?.profiles_discovered ?? 0, tone: "text-brand-600" },
          { label: "Verified", value: stats?.verified_profiles ?? 0, tone: "text-success-600" },
          { label: "Needs Review", value: stats?.needs_review ?? 0, tone: "text-warning-600" },
          { label: "No Profiles", value: stats?.businesses_not_found ?? 0, tone: "text-ink-500" },
          { label: "Failed Tasks", value: stats?.failed_tasks ?? 0, tone: "text-danger-600" },
        ].map((card) => (
          <div key={card.label} className="rounded-card border border-ink-200 bg-white px-4 py-3 shadow-card">
            <div className="text-xs font-medium text-ink-500">{card.label}</div>
            <div className={`mt-1 text-2xl font-semibold tabular-nums ${card.tone}`}>{card.value}</div>
          </div>
        ))}
      </div>

      {/* Live Worker Queue Progress */}
      {(activeWorkerTasks.length > 0 || liveTasks.length > 0) && (
        <Card
          title="Discovery Queue Progress"
          action={
            <span className="text-xs text-ink-500">
              {activeWorkerTasks.length ? `${activeWorkerTasks.length} active` : "Worker idle"}
            </span>
          }
        >
          <div className="space-y-2">
            {liveTasks.slice(0, 6).map((t) => (
              <div key={t.task_id} className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-ink-100 bg-ink-50 px-3 py-2 text-xs">
                <div className="flex items-center gap-2">
                  <Badge tone={STATUS_BADGE[t.task_status] ?? "slate"}>{t.task_status}</Badge>
                  <span className="font-medium text-ink-800">{t.business_name || t.business_id}</span>
                  {t.error_message && <span className="text-ink-500">· {t.error_message}</span>}
                </div>
                {t.task_status === "Queued" && (
                  <Button
                    size="sm"
                    variant="ghost"
                    icon={<XCircle className="h-3.5 w-3.5" />}
                    onClick={() => cancelTask.mutate(t.task_id)}
                  >
                    Cancel
                  </Button>
                )}
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Business Selection & Discovered Profiles Table */}
      <Card
        title="Collected Businesses"
        action={
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-56">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-ink-400" />
              <Input
                value={search}
                onChange={(e) => { setSearch(e.target.value); setPage(1); }}
                placeholder="Search business or city…"
                className="pl-8"
              />
            </div>
            <Select
              value={website}
              onChange={(e) => { setWebsite(e.target.value); setPage(1); }}
              className="w-40"
            >
              <option value="">All websites</option>
              <option value="with">With website</option>
              <option value="without">Without website</option>
            </Select>
            <Select
              value={socialStatus}
              onChange={(e) => { setSocialStatus(e.target.value); setPage(1); }}
              className="w-40"
            >
              <option value="">All statuses</option>
              <option value="Unprocessed">Unprocessed</option>
              <option value="Verified">Verified</option>
              <option value="Needs Review">Needs Review</option>
              <option value="Not Found">Not Found</option>
              <option value="Failed">Failed</option>
            </Select>
          </div>
        }
      >
        {businesses.isLoading ? (
          <TableSkeleton rows={6} />
        ) : businesses.isError ? (
          <ErrorState error={businesses.error} onRetry={() => void businesses.refetch()} />
        ) : items.length === 0 ? (
          <EmptyState
            title="No businesses match these filters"
            message="Collect leads via Search Configuration or clear your current filters."
          />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-ink-200 text-xs font-medium text-ink-500">
                    <th className="w-9 py-2.5 pl-2">
                      <input
                        type="checkbox"
                        checked={allVisibleSelected}
                        onChange={toggleAllVisible}
                        aria-label="Select all visible businesses"
                        className="h-4 w-4 rounded border-ink-300 accent-brand-600"
                      />
                    </th>
                    <th className="py-2.5 pr-4">Business</th>
                    <th className="py-2.5 pr-4">Website</th>
                    <th className="py-2.5 pr-4">Discovered Profiles</th>
                    <th className="py-2.5 pr-4">Status</th>
                    <th className="py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-ink-100">
                  {items.map((biz) => {
                    const checked = selectedIds.includes(biz.business_id);
                    return (
                      <tr key={biz.business_id} className="hover:bg-ink-50/70">
                        <td className="py-3 pl-2 align-top">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleOne(biz.business_id)}
                            aria-label={`Select ${biz.business_name}`}
                            className="mt-0.5 h-4 w-4 rounded border-ink-300 accent-brand-600"
                          />
                        </td>
                        <td className="py-3 pr-4 align-top">
                          <button
                            type="button"
                            onClick={() => setActiveBiz(biz)}
                            className="text-left font-medium text-ink-800 hover:text-brand-600 hover:underline"
                          >
                            {biz.business_name}
                          </button>
                          <div className="mt-0.5 text-xs text-ink-500">
                            {[biz.category, biz.location || biz.city].filter(Boolean).join(" · ")}
                          </div>
                        </td>
                        <td className="py-3 pr-4 align-top text-xs">
                          {biz.website_url ? (
                            <span className="inline-flex items-center gap-1 text-brand-600">
                              <Globe className="h-3.5 w-3.5" /> Yes
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-ink-400">
                              <GlobeLock className="h-3.5 w-3.5" /> None
                            </span>
                          )}
                        </td>
                        <td className="py-3 pr-4 align-top">
                          {biz.profiles.length ? (
                            <div className="flex flex-wrap gap-1.5">
                              {biz.profiles.map((p) => {
                                const meta = SOCIAL_PLATFORM_META[p.platform];
                                return (
                                  <a
                                    key={p.profile_id}
                                    href={p.profile_url || "#"}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 rounded-full border border-ink-200 bg-white px-2 py-0.5 text-xs text-ink-700 hover:border-brand-300 hover:text-brand-600"
                                  >
                                    <span className="font-semibold">{meta?.short || p.platform}</span>
                                    {p.verification_status === "Verified" && <CheckCircle2 className="h-3 w-3 text-success-600" />}
                                  </a>
                                );
                              })}
                            </div>
                          ) : (
                            <span className="text-xs text-ink-400">—</span>
                          )}
                        </td>
                        <td className="py-3 pr-4 align-top">
                          <Badge tone={STATUS_BADGE[biz.social_status] ?? "slate"}>{biz.social_status}</Badge>
                        </td>
                        <td className="py-3 text-right align-top">
                          <Button size="sm" variant="secondary" onClick={() => setActiveBiz(biz)}>
                            Manage
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <Pagination
              page={businesses.data?.page ?? 1}
              pageSize={businesses.data?.pageSize ?? 25}
              total={businesses.data?.total ?? 0}
              onPage={setPage}
            />
          </>
        )}
      </Card>

      {activeBiz && (
        <Drawer
          open
          onClose={() => setActiveBiz(null)}
          title={
            <div>
              <div className="truncate">{activeBiz.business_name}</div>
              <div className="mt-0.5 text-xs font-normal text-ink-500">
                {[activeBiz.category, activeBiz.location].filter(Boolean).join(" · ")}
              </div>
            </div>
          }
        >
          <div className="space-y-4 p-5">
            <SocialProfilesSection business={activeBiz} onDiscoveryQueued={() => void workerTasks.refetch()} />
          </div>
        </Drawer>
      )}
    </div>
  );
}
