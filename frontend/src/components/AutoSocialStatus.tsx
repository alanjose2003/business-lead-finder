import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "../lib/api";
import { formatNumber } from "../lib/format";
import { useSettingsQuery } from "../lib/queries";
import { useSocialOverview } from "../lib/social";
import { Badge, Button, Card, Skeleton, Switch, showError } from "./ui";

/**
 * Automatic social discovery: on/off, and what the background worker is doing.
 * Turning it off only stops NEW businesses being queued; results and existing tasks are kept.
 */
export function AutoSocialStatus({ withSwitch = false }: { withSwitch?: boolean }) {
  const qc = useQueryClient();
  const settings = useSettingsQuery();
  const overview = useSocialOverview();
  const toggle = useMutation({
    mutationFn: (enabled: boolean) => api("updateSettings", { auto_social_discovery: enabled }),
    onSuccess: (_d, enabled) => {
      void qc.invalidateQueries({ queryKey: ["settings"] });
      void qc.invalidateQueries({ queryKey: ["social", "overview"] });
      toast.success(enabled ? "Automatic social discovery is ON" : "Automatic social discovery is OFF");
    },
    onError: showError,
  });

  const backlog = useMutation({
    mutationFn: () => api<{ queued: number; remaining: number }>("queueSocialBacklog"),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ["social"] });
      toast.success(r.queued
        ? `Queued ${r.queued} business${r.queued === 1 ? "" : "es"}${r.remaining ? `; click again for the remaining ${r.remaining}` : ""}.`
        : "Every business already has a discovery task.");
    },
    onError: showError,
  });

  const o = overview.data;
  const enabled = settings.data?.auto_social_discovery ?? o?.auto_enabled;
  const tiles: [string, number | undefined][] = [
    ["Waiting", o?.queued_tasks],
    ["Processing", o?.processing_tasks],
    ["Completed", o?.completed_tasks],
    ["Failed", o?.failed_tasks],
    ["Profiles found", o?.profiles_discovered],
  ];

  return (
    <Card
      title="Automatic social discovery"
      action={enabled === undefined ? undefined : <Badge tone={enabled ? "green" : "slate"}>{enabled ? "ON" : "OFF"}</Badge>}
    >
      <div className="space-y-4">
        {withSwitch && (
          <div className="flex items-start justify-between gap-4">
            <p className="text-sm text-ink-600">
              When new businesses are saved, find their social media profiles in the background. Turning this off stops new
              businesses from being queued; profiles already found and tasks already queued are kept.
            </p>
            <Switch
              checked={Boolean(enabled)}
              disabled={settings.isLoading || toggle.isPending}
              onChange={(v) => toggle.mutate(v)}
              label="Toggle automatic social media discovery"
            />
          </div>
        )}
        {withSwitch && (
          <div className="flex items-center justify-between gap-4">
            <p className="text-sm text-ink-600">Leads found before this was switched on have no social links yet.</p>
            <Button variant="outline" loading={backlog.isPending} onClick={() => backlog.mutate()}>
              Find links for existing leads
            </Button>
          </div>
        )}
        {overview.isLoading ? <Skeleton className="h-16" /> : (
          <dl className="grid grid-cols-3 gap-3">
            {tiles.map(([label, value]) => (
              <div key={label} className="rounded-control border border-ink-100 bg-white px-3 py-2">
                <dt className="text-xs text-ink-500">{label}</dt>
                <dd className="text-lg font-semibold text-ink-900">{value === undefined ? "—" : formatNumber(value)}</dd>
              </div>
            ))}
          </dl>
        )}
        {overview.isError && <p className="text-xs text-danger-700">Could not load the discovery status.</p>}
      </div>
    </Card>
  );
}
