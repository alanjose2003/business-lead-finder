import { useEffect, useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Info, Play, Square } from "lucide-react";
import { api } from "../lib/api";
import type { Settings } from "../lib/types";
import { SCHEDULE_LABELS, formatNumber, humanize } from "../lib/format";
import { Badge, Button, Card, ErrorState, Field, Input, PageHeader, Select, Skeleton, Switch, showError } from "../components/ui";
import { useRecentlyQueued, useRunNow, useSettingsQuery, useStopRun } from "../lib/queries";
import NotificationSettings from "../components/NotificationSettings";
import { AutoSocialStatus } from "../components/AutoSocialStatus";

const LIMITS = {
  daily_credit_budget: [10, 3000],
  batch_size: [5, 100],
  search_radius_meters: [1000, 50000],
} as const;
type NumKey = keyof typeof LIMITS;

export default function SettingsPage() {
  const queryClient = useQueryClient();
  const q = useSettingsQuery();
  const runNow = useRunNow();
  const stopRun = useStopRun();
  const recentlyQueued = useRecentlyQueued(runNow.isSuccess);
  const [schedule, setSchedule] = useState("");
  const [nums, setNums] = useState<Record<NumKey, string>>({ daily_credit_budget: "", batch_size: "", search_radius_meters: "" });
  const [errors, setErrors] = useState<Partial<Record<NumKey, string>>>({});

  useEffect(() => {
    if (!q.data) return;
    setSchedule(q.data.schedule);
    setNums({
      daily_credit_budget: String(q.data.daily_credit_budget),
      batch_size: String(q.data.batch_size),
      search_radius_meters: String(q.data.search_radius_meters),
    });
  }, [q.data]);

  const applied = (s: Settings) => {
    queryClient.setQueryData(["settings"], s);
    void queryClient.invalidateQueries({ queryKey: ["overview"] });
  };

  const toggle = useMutation({
    mutationFn: (on: boolean) => api<Settings>(on ? "startAutomation" : "stopAutomation"),
    onSuccess: (s) => { applied(s); toast.success(s.automation.enabled ? "Automation is ON" : "Automation is OFF"); },
    onError: showError,
  });

  const save = useMutation({
    mutationFn: () => api<Settings>("updateSettings", {
      schedule,
      daily_credit_budget: Number(nums.daily_credit_budget),
      batch_size: Number(nums.batch_size),
      search_radius_meters: Number(nums.search_radius_meters),
    }),
    onSuccess: (s) => { applied(s); toast.success("Settings saved"); },
    onError: showError,
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const next: typeof errors = {};
    (Object.keys(LIMITS) as NumKey[]).forEach(k => {
      const v = Number(nums[k]);
      const [min, max] = LIMITS[k];
      if (!Number.isInteger(v) || v < min || v > max) next[k] = `Enter a whole number from ${formatNumber(min)} to ${formatNumber(max)}.`;
    });
    setErrors(next);
    if (Object.keys(next).length === 0) save.mutate();
  };

  if (q.isError) return <><PageHeader title="Settings" /><Card><ErrorState error={q.error} onRetry={() => q.refetch()} /></Card></>;
  const s = q.data;
  const auto = s?.automation;
  const dirty = s ? schedule !== s.schedule
    || Number(nums.daily_credit_budget) !== s.daily_credit_budget
    || Number(nums.batch_size) !== s.batch_size
    || Number(nums.search_radius_meters) !== s.search_radius_meters : false;

  return (
    <>
      <PageHeader
        title="Settings"
        actions={
          <div className="flex items-center gap-2">
            <Button variant={q.data?.automation.job_in_progress || recentlyQueued ? "danger" : "danger-outline"} icon={<Square className="h-4 w-4" />} loading={stopRun.isPending} onClick={() => stopRun.mutate()}>Stop run</Button>
            <Button variant="primary" icon={<Play className="h-4 w-4" />} loading={runNow.isPending} onClick={() => runNow.mutate()}>Run now</Button>
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card>
            {!auto ? <Skeleton className="h-12" /> : (
              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2 text-sm font-semibold text-ink-900">
                    Automation {auto.enabled ? <Badge tone="green">ON</Badge> : <Badge>OFF</Badge>}
                  </div>
                  <p className="mt-1 text-sm text-ink-500">
                    {auto.enabled
                      ? `Runs ${(SCHEDULE_LABELS[auto.schedule] ?? auto.schedule).toLowerCase()} and searches your enabled rows.`
                      : "Turn on to search for new businesses automatically."}
                  </p>
                </div>
                <Switch checked={auto.enabled} disabled={toggle.isPending} onChange={v => toggle.mutate(v)} label="Automation" />
              </div>
            )}
          </Card>

          <Card title="Schedule and limits">
            {!s ? <Skeleton className="h-56" /> : (
              <form onSubmit={submit} className="grid grid-cols-1 gap-4 sm:grid-cols-2" noValidate>
                <Field label="Schedule" hint="When automation is ON, a run starts at this interval (India time).">
                  {id => (
                    <Select id={id} value={schedule} onChange={e => setSchedule(e.target.value)}>
                      {s.schedules.map(k => <option key={k} value={k}>{SCHEDULE_LABELS[k] ?? humanize(k)}</option>)}
                    </Select>
                  )}
                </Field>
                <Field label="Daily credit budget" error={errors.daily_credit_budget} hint="Geoapify credits per day (10–3,000). The free plan gives 3,000.">
                  {id => <Input id={id} type="number" min={10} max={3000} value={nums.daily_credit_budget} onChange={e => setNums(n => ({ ...n, daily_credit_budget: e.target.value }))} />}
                </Field>
                <Field label="Batch size" error={errors.batch_size} hint="Businesses checked per step (5–100).">
                  {id => <Input id={id} type="number" min={5} max={100} value={nums.batch_size} onChange={e => setNums(n => ({ ...n, batch_size: e.target.value }))} />}
                </Field>
                <Field label="Search radius (metres)" error={errors.search_radius_meters} hint="Used when a place has no boundary on the map (1,000–50,000).">
                  {id => <Input id={id} type="number" min={1000} max={50000} step={500} value={nums.search_radius_meters} onChange={e => setNums(n => ({ ...n, search_radius_meters: e.target.value }))} />}
                </Field>
                <div className="sm:col-span-2">
                  <Button type="submit" variant="primary" loading={save.isPending} disabled={!dirty}>Save</Button>
                </div>
              </form>
            )}
          </Card>

          <NotificationSettings />
        </div>

        <div className="space-y-6">
          <Card title="Status">
            {!auto || !s ? <Skeleton className="h-32" /> : (
              <dl className="space-y-3 text-sm">
                <div>
                  <dt className="text-ink-500">Credits used today</dt>
                  <dd className="font-medium text-ink-800">{formatNumber(auto.credits_used_today)} of {formatNumber(s.daily_credit_budget)}</dd>
                  <div className="mt-1.5 h-2 rounded-full bg-ink-100">
                    <div className="h-2 rounded-full bg-brand-500" style={{ width: `${Math.min(100, (auto.credits_used_today / Math.max(1, s.daily_credit_budget)) * 100)}%` }} />
                  </div>
                </div>
                <div>
                  <dt className="text-ink-500">Job in progress</dt>
                  <dd className="font-medium text-ink-800">
                    {auto.job_in_progress ? `${formatNumber(auto.job_in_progress.processed_so_far)} businesses processed` : "None"}
                  </dd>
                  {auto.job_in_progress?.note && <dd className="text-xs text-warning-700">{auto.job_in_progress.note}</dd>}
                </div>
                <div>
                  <dt className="text-ink-500">Schedule trigger</dt>
                  <dd className="font-medium text-ink-800">
                    {!auto.enabled ? "None (automation is off)"
                      : auto.scheduled_triggers === 1 && auto.installed_schedule
                        ? <>Runs {(SCHEDULE_LABELS[auto.installed_schedule] ?? humanize(auto.installed_schedule)).toLowerCase()}</>
                        : auto.scheduled_triggers === undefined ? "—" : <span className="text-warning-700">Not matching the schedule. Reload this page to repair it.</span>}
                  </dd>
                  {auto.enabled && auto.installed_schedule && auto.installed_schedule !== auto.schedule && (
                    <dd className="text-xs text-warning-700">Saved schedule: {SCHEDULE_LABELS[auto.schedule] ?? auto.schedule}</dd>
                  )}
                </div>
                <div>
                  <dt className="text-ink-500">Active triggers</dt>
                  <dd className="font-medium text-ink-800">
                    {auto.triggers.length ? <ul className="list-inside list-disc font-normal">{auto.triggers.map((t, i) => <li key={i}>{t}</li>)}</ul> : "None"}
                  </dd>
                </div>
              </dl>
            )}
          </Card>

          <AutoSocialStatus withSwitch />

          <div className="flex gap-3 rounded-card border border-brand-200 bg-brand-50 p-4 text-sm text-brand-900">
            <Info className="mt-0.5 h-4 w-4 shrink-0" />
            <p>Runs on Google's servers, so your computer can be off. Free limits: about 80 businesses per run, roughly 1,500 per day, and 3,000 Geoapify credits per day.</p>
          </div>
        </div>
      </div>
    </>
  );
}
