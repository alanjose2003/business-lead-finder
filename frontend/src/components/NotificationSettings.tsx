import type { ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Bell, BellOff } from "lucide-react";
import { api } from "../lib/api";
import type { NotificationSettings as Prefs } from "../lib/types";
import { Badge, Card, ErrorState, Skeleton, Switch, showError } from "./ui";

const KEY = ["notification-settings"];

/**
 * Follow-up Notification Settings for the signed-in user. Saved on the server,
 * so they stay the same after logout/login and on every device.
 */
export default function NotificationSettings() {
  const queryClient = useQueryClient();
  const q = useQuery({ queryKey: KEY, queryFn: () => api<Prefs>("getNotificationSettings") });

  const save = useMutation({
    mutationFn: (change: Partial<Omit<Prefs, "recipient">>) => api<Prefs>("updateNotificationSettings", change),
    onSuccess: (prefs, change) => {
      queryClient.setQueryData(KEY, prefs);
      void queryClient.invalidateQueries({ queryKey: ["follow-ups"] });
      if (change.enabled !== undefined) toast.success(prefs.enabled ? "Follow-up alerts are ON" : "Follow-up alerts are OFF");
      else toast.success("Notification settings saved");
    },
    onError: showError,
  });

  const p = q.data;
  const busy = save.isPending;

  return (
    <Card title="Follow-up Notification Settings">
      {q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : !p ? <Skeleton className="h-40" /> : (
        <div className="space-y-4">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                {p.enabled ? <Bell className="h-4 w-4 text-indigo-600" /> : <BellOff className="h-4 w-4 text-slate-400" />}
                Follow-up alerts {p.enabled ? <Badge tone="green">ON</Badge> : <Badge>OFF</Badge>}
              </div>
              <p className="mt-1 text-sm text-slate-500">
                {p.enabled
                  ? "On a lead's follow-up date you get a reminder for leads where you set the date."
                  : "Off: no new dashboard notifications or reminder emails. Follow-up dates and remarks are kept."}
              </p>
            </div>
            <Switch checked={p.enabled} disabled={busy} onChange={(v) => save.mutate({ enabled: v })} label="Follow-up alerts" />
          </div>

          <div className={p.enabled ? "divide-y divide-slate-100 rounded-lg border border-slate-200" : "divide-y divide-slate-100 rounded-lg border border-slate-200 opacity-60"}>
            <Option
              title="Dashboard notifications"
              text="Show due and overdue follow-ups under the bell at the top of the dashboard."
              checked={p.dashboard}
              disabled={busy || !p.enabled}
              onChange={(v) => save.mutate({ dashboard: v })}
            />
            <Option
              title="Email notifications"
              text={<>Send one reminder email per follow-up date to <span className="font-medium text-slate-700 [overflow-wrap:anywhere]">{p.recipient}</span>.</>}
              checked={p.email}
              disabled={busy || !p.enabled}
              onChange={(v) => save.mutate({ email: v })}
            />
          </div>

          <p className="text-xs text-slate-500">
            Reminders are sent to the email you sign in with. Leads whose reminder was turned off on their own stay off when you turn alerts on here.
          </p>
        </div>
      )}
    </Card>
  );
}

function Option({ title, text, checked, disabled, onChange }: {
  title: string; text: ReactNode; checked: boolean; disabled: boolean; onChange: (v: boolean) => void;
}) {
  return (
    <div className="flex items-start justify-between gap-4 p-3">
      <div className="min-w-0">
        <p className="text-sm font-medium text-slate-800">{title}</p>
        <p className="mt-0.5 text-xs text-slate-500">{text}</p>
      </div>
      <Switch checked={checked} disabled={disabled} onChange={onChange} label={title} />
    </div>
  );
}
