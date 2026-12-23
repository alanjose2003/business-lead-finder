import { toast } from "sonner";
import { CheckCircle2, CircleAlert, CircleDashed, PlugZap } from "lucide-react";
import { Badge, Button, Card, ErrorState, Skeleton, showError } from "../ui";
import { useConfigStatus, useTestConnection, type WaConfigStatus } from "../../lib/whatsapp";

const when = (ms: number) => ms ? new Date(ms).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "Never";

function headline(s: WaConfigStatus): { tone: "green" | "red" | "amber" | "slate"; label: string } {
  if (s.connection === "not_configured") return { tone: "slate", label: "Not configured" };
  if (s.connection === "failed") return { tone: "red", label: "Connection failed" };
  if (s.webhook === "not_verified") return { tone: "amber", label: s.connection === "connected" ? "Webhook not verified" : "Not tested" };
  return s.connection === "connected" ? { tone: "green", label: "Connected" } : { tone: "amber", label: "Not tested yet" };
}

/** WhatsApp connection status (settings page). Shows names and times only: keys live in Apps Script Script Properties. */
export default function WhatsAppConfigCard() {
  const q = useConfigStatus();
  const test = useTestConnection();
  if (q.isLoading) return <Card title="WhatsApp API Configuration" compact><Skeleton className="h-24 w-full" /></Card>;
  if (q.isError || !q.data) return <Card title="WhatsApp API Configuration" compact><ErrorState error={q.error} onRetry={() => q.refetch()} /></Card>;
  const s = q.data;
  const h = headline(s);
  const Icon = h.tone === "green" ? CheckCircle2 : h.tone === "red" ? CircleAlert : CircleDashed;
  const row = (label: string, value: string) => <div className="flex justify-between gap-3 text-sm"><dt className="text-ink-500">{label}</dt><dd className="min-w-0 truncate text-right text-ink-800">{value}</dd></div>;

  return (
    <Card title="WhatsApp API Configuration" compact
      action={<Button size="sm" icon={<PlugZap className="h-4 w-4" />} loading={test.isPending} disabled={!s.configured}
        onClick={() => test.mutate(undefined, { onSuccess: d => d.connection === "connected" ? toast.success("WhatsApp is connected.") : toast.error("The connection test failed."), onError: showError })}>Test connection</Button>}>
      <div className="mb-3 flex items-center gap-2"><Icon className="h-5 w-5 text-ink-500" /><Badge tone={h.tone}>{h.label}</Badge></div>
      <dl className="space-y-1.5">
        {row("API connection", s.connection === "connected" ? "Working" : s.connection === "failed" ? "Failed" : s.connection === "untested" ? "Not tested yet" : "Keys missing")}
        {row("Phone number", s.phone ? `${s.phone}${s.verifiedName ? " · " + s.verifiedName : ""}` : s.configured ? "Run a test to read it" : "Not set")}
        {row("Webhook", s.webhook === "receiving" ? "Receiving messages" : s.webhook === "verified" ? "Verified, nothing received yet" : "Not verified")}
        {row("Last webhook message", when(s.lastWebhookAt))}
        {row("Last connection test", when(s.lastTestAt))}
      </dl>
      {s.lastError && <p className="mt-2 rounded-control bg-danger-50 px-3 py-2 text-xs text-danger-700">{s.lastError}</p>}
      {s.missing.length > 0 && (
        <p className="mt-2 text-xs text-ink-600">Add in Apps Script → Project Settings → Script Properties: {s.missing.map(m => <code key={m} className="mr-1 rounded bg-ink-100 px-1">{m}</code>)}</p>
      )}
      <p className="mt-2 text-xs text-ink-400">Keys are stored only in Apps Script. This page never shows them.</p>
    </Card>
  );
}
