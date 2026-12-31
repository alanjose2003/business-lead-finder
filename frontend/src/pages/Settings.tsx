import { useEffect, useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Info } from "lucide-react";
import { api } from "../lib/api";
import type { Settings } from "../lib/types";
import { SCHEDULE_LABELS, formatNumber, humanize } from "../lib/format";
import { Button, Card, ErrorState, Field, Input, PageHeader, Select, Skeleton, showError } from "../components/ui";
import { useSettingsQuery } from "../lib/queries";
import { useAuth } from "../lib/auth";
import NotificationSettings from "../components/NotificationSettings";

const LIMITS = {
  daily_credit_budget: [10, 3000],
  batch_size: [5, 100],
  search_radius_meters: [1000, 50000],
} as const;
type NumKey = keyof typeof LIMITS;

/** Administrators get the schedule and system limits; everyone else gets their own notification settings. */
export default function SettingsPage() {
  const { can } = useAuth();
  if (can("MANAGE_GLOBAL_SETTINGS")) return <SchedulerSettings />;
  return (
    <>
      <PageHeader title="Settings" description="Your personal preferences." />
      <div className="max-w-2xl"><NotificationSettings /></div>
    </>
  );
}

function SchedulerSettings() {
  const queryClient = useQueryClient();
  const q = useSettingsQuery();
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

  if (q.isError) return <><PageHeader dark title="Scheduler" /><Card><ErrorState error={q.error} onRetry={() => q.refetch()} /></Card></>;
  const s = q.data;
  const auto = s?.automation;
  const dirty = s ? schedule !== s.schedule
    || Number(nums.daily_credit_budget) !== s.daily_credit_budget
    || Number(nums.batch_size) !== s.batch_size
    || Number(nums.search_radius_meters) !== s.search_radius_meters : false;

  return (
    <>
      <PageHeader dark title="Scheduler" description="When the company looks for new businesses on its own, how much it may use each day, and follow-up reminders." />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card title="Automatic Lead Search" compact>
            {!s ? <Skeleton className="h-56" /> : (
              <form onSubmit={submit} className="grid grid-cols-1 gap-2.5 sm:grid-cols-2" noValidate>
                <Field label="Search Frequency" hint="How often the system looks for new businesses by itself, once automation is on (India time).">
                  {id => (
                    <Select id={id} value={schedule} onChange={e => setSchedule(e.target.value)}>
                      {s.schedules.map(k => <option key={k} value={k}>{SCHEDULE_LABELS[k] ?? humanize(k)}</option>)}
                    </Select>
                  )}
                </Field>
                <Field label="Daily Search Allowance" error={errors.daily_credit_budget} hint="The most the company can search per day (10–3,000). The free plan allows 3,000.">
                  {id => <Input id={id} type="number" min={10} max={3000} value={nums.daily_credit_budget} onChange={e => setNums(n => ({ ...n, daily_credit_budget: e.target.value }))} />}
                </Field>
                <Field label="Businesses per Round" error={errors.batch_size} hint="How many businesses are checked at a time (5–100). Smaller rounds are gentler on the daily allowance.">
                  {id => <Input id={id} type="number" min={5} max={100} value={nums.batch_size} onChange={e => setNums(n => ({ ...n, batch_size: e.target.value }))} />}
                </Field>
                <Field label="Default Search Area (km)" error={errors.search_radius_meters} hint="How far around a place to look when the map has no boundary for it (1–50 km).">
                  {id => <Input id={id} type="number" min={1} max={50} step={1} value={nums.search_radius_meters === "" ? "" : String(Number(nums.search_radius_meters) / 1000)} onChange={e => setNums(n => ({ ...n, search_radius_meters: e.target.value === "" ? "" : String(Math.round(Number(e.target.value) * 1000)) }))} />}
                </Field>
                <div className="sm:col-span-2">
                  <Button type="submit" variant="primary" loading={save.isPending} disabled={!dirty}>Save</Button>
                </div>
              </form>
            )}
          </Card>

          <NotificationSettings />

        </div>

        <div className="space-y-4">
          <Card title="Status" compact>
            {!auto || !s ? <Skeleton className="h-32" /> : (
              <dl className="space-y-1.5 text-xs">
                <div>
                  <dt className="text-ink-500">Search Allowance Used Today</dt>
                  <dd className="font-medium text-ink-800">{formatNumber(auto.credits_used_today)} of {formatNumber(s.daily_credit_budget)}</dd>
                  <div className="mt-1 h-1.5 rounded-full bg-ink-100">
                    <div className="h-1.5 rounded-full bg-brand-500" style={{ width: `${Math.min(100, (auto.credits_used_today / Math.max(1, s.daily_credit_budget)) * 100)}%` }} />
                  </div>
                </div>
                <div>
                  <dt className="text-ink-500">Job in Progress</dt>
                  <dd className="font-medium text-ink-800">
                    {auto.job_in_progress ? `${formatNumber(auto.job_in_progress.processed_so_far)} businesses processed` : "None"}
                  </dd>
                  {auto.job_in_progress?.note && <dd className="text-xs text-warning-700">{auto.job_in_progress.note}</dd>}
                </div>
                <div>
                  <dt className="text-ink-500">Schedule Trigger</dt>
                  <dd className="font-medium text-ink-800">
                    {!auto.enabled ? "None (Automation Is Off)"
                      : auto.scheduled_triggers === 1 && auto.installed_schedule
                        ? <>Runs {(SCHEDULE_LABELS[auto.installed_schedule] ?? humanize(auto.installed_schedule)).toLowerCase()}</>
                        : auto.scheduled_triggers === undefined ? "—" : <span className="text-warning-700">Not matching the schedule. Reload this page to repair it.</span>}
                  </dd>
                  {auto.enabled && auto.installed_schedule && auto.installed_schedule !== auto.schedule && (
                    <dd className="text-xs text-warning-700">Saved schedule: {SCHEDULE_LABELS[auto.schedule] ?? auto.schedule}</dd>
                  )}
                </div>
                <div>
                  <dt className="text-ink-500">Active Triggers</dt>
                  <dd className="font-medium text-ink-800">
                    {auto.triggers.length ? <ul className="list-inside list-disc font-normal">{auto.triggers.map((t, i) => <li key={i}>{t}</li>)}</ul> : "None"}
                  </dd>
                </div>
              </dl>
            )}
          </Card>

          <div className="card-dark relative overflow-hidden rounded-card border border-forest-700/60 bg-gradient-to-br from-forest-950 via-forest-900 to-forest-800 text-white shadow-card flex gap-2 p-3 text-xs">
            <Info className="mt-0.5 h-4 w-4 shrink-0" />
            <p>Runs on Google's servers, so your computer can be off. Free limits: about 80 businesses per run, roughly 1,500 per day, and 3,000 Geoapify credits per day.</p>
          </div>
        </div>
      </div>
    </>
  );
}
