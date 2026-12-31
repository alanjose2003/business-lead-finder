import { useEffect, useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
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

  // Refill the form only when a saved value changes: a status refresh during a run must not undo what is being typed.
  useEffect(() => {
    if (!q.data) return;
    setSchedule(q.data.schedule);
    setNums({
      daily_credit_budget: String(q.data.daily_credit_budget),
      batch_size: String(q.data.batch_size),
      search_radius_meters: String(q.data.search_radius_meters),
    });
  }, [q.data?.schedule, q.data?.daily_credit_budget, q.data?.batch_size, q.data?.search_radius_meters]);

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

  const frequency = (k: string) => SCHEDULE_LABELS[k] ?? humanize(k);
  const broken = auto?.enabled && !(auto.scheduled_triggers === 1 && auto.installed_schedule) && auto.scheduled_triggers !== undefined;
  const pending = auto?.enabled && auto.installed_schedule && auto.installed_schedule !== auto.schedule;

  return (
    <>
      <PageHeader dark title="Scheduler" description="Automatic lead search and follow-up reminders. It runs on its own, even when your computer is off." />

      <div className="space-y-4">
        <Card title="Status" compact>
          {!auto || !s ? <Skeleton className="h-16" /> : (
            <>
              <dl className="grid grid-cols-1 gap-4 text-sm sm:grid-cols-3">
                <div>
                  <dt className="text-xs text-ink-500">Automatic Search</dt>
                  <dd className="mt-1 font-semibold text-ink-900">
                    {!auto.enabled ? "Off" : auto.installed_schedule ? `On, ${frequency(auto.installed_schedule).toLowerCase()}` : "On"}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-ink-500">Allowance Used Today</dt>
                  <dd className="mt-1 font-semibold text-ink-900">{formatNumber(auto.credits_used_today)} of {formatNumber(s.daily_credit_budget)}</dd>
                  <div aria-hidden className="mt-1.5 h-1.5 rounded-full bg-ink-100">
                    <div className="h-1.5 rounded-full bg-brand-500" style={{ width: `${Math.min(100, (auto.credits_used_today / Math.max(1, s.daily_credit_budget)) * 100)}%` }} />
                  </div>
                </div>
                <div>
                  <dt className="text-xs text-ink-500">Current Run</dt>
                  <dd className="mt-1 font-semibold text-ink-900">
                    {auto.job_in_progress ? `${formatNumber(auto.job_in_progress.processed_so_far)} businesses processed` : "Not running"}
                  </dd>
                </div>
              </dl>
              {auto.job_in_progress?.note && <p className="mt-2 text-xs text-warning-700">{auto.job_in_progress.note}</p>}
              {broken && <p className="mt-2 text-xs text-warning-700">The timer does not match the schedule. Reload this page to repair it.</p>}
              {pending && <p className="mt-2 text-xs text-warning-700">Saved schedule: {frequency(auto.schedule)}</p>}
            </>
          )}
        </Card>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <Card title="Automatic Lead Search" compact className="lg:col-span-2">
            {!s ? <Skeleton className="h-40" /> : (
              <form onSubmit={submit} noValidate>
                <div className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2">
                  <Field label="Search Frequency" hint="India time">
                    {id => (
                      <Select id={id} value={schedule} onChange={e => setSchedule(e.target.value)}>
                        {s.schedules.map(k => <option key={k} value={k}>{frequency(k)}</option>)}
                      </Select>
                    )}
                  </Field>
                  <Field label="Daily Search Allowance" error={errors.daily_credit_budget} hint="10 to 3,000 per day">
                    {id => <Input id={id} type="number" min={10} max={3000} value={nums.daily_credit_budget} onChange={e => setNums(n => ({ ...n, daily_credit_budget: e.target.value }))} />}
                  </Field>
                  <Field label="Businesses per Round" error={errors.batch_size} hint="5 to 100">
                    {id => <Input id={id} type="number" min={5} max={100} value={nums.batch_size} onChange={e => setNums(n => ({ ...n, batch_size: e.target.value }))} />}
                  </Field>
                  <Field label="Default Search Area (km)" error={errors.search_radius_meters && "Enter a number from 1 to 50."} hint="1 to 50 km, for places without a map boundary">
                    {id => <Input id={id} type="number" min={1} max={50} step={1} value={nums.search_radius_meters === "" ? "" : String(Number(nums.search_radius_meters) / 1000)} onChange={e => setNums(n => ({ ...n, search_radius_meters: e.target.value === "" ? "" : String(Math.round(Number(e.target.value) * 1000)) }))} />}
                  </Field>
                </div>
                <div className="mt-4 flex justify-end border-t border-ink-100 pt-3">
                  <Button type="submit" variant="primary" loading={save.isPending} disabled={!dirty}>Save Changes</Button>
                </div>
              </form>
            )}
          </Card>

          <div className="[&>*]:h-full"><NotificationSettings /></div>
        </div>
      </div>
    </>
  );
}
