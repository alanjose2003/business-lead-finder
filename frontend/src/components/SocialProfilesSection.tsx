import { useState } from "react";
import { Check, Copy, ExternalLink, Pencil, RefreshCw, Sparkles, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { safeUrl } from "../lib/format";
import {
  SOCIAL_PLATFORM_META,
  SOCIAL_STATUSES,
  startDiscoveryForBusiness,
  useBusinessSocialProfiles,
  useSocialMutations,
  type WorkerBusinessPayload,
} from "../lib/social";
import type { SocialProfile, SocialVerificationStatus } from "../lib/types";
import { Badge, Button, Input, Select } from "./ui";

const STATUS_TONE: Record<SocialVerificationStatus, "green" | "amber" | "slate" | "red"> = {
  Verified: "green",
  "Needs Review": "amber",
  "Not Found": "slate",
  "Discovery Failed": "red",
};

export function SocialProfilesSection({
  business,
  onDiscoveryQueued,
}: {
  business: WorkerBusinessPayload;
  onDiscoveryQueued?: (taskId: string) => void;
}) {
  const { data: profiles = [], isLoading } = useBusinessSocialProfiles(business.business_id);
  const { updateProfile, deleteProfile, invalidate } = useSocialMutations();
  const [starting, setStarting] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editUrl, setEditUrl] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleDiscover = async (force: boolean) => {
    setStarting(true);
    try {
      const res = await startDiscoveryForBusiness(business, force);
      invalidate();
      onDiscoveryQueued?.(res.task.task_id);
      toast.success(res.deduplicated ? "Discovery is already queued for this business" : "Social discovery started");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not start discovery");
    } finally {
      setStarting(false);
    }
  };

  const handleCopy = async (profile: SocialProfile) => {
    if (!profile.profile_url) return;
    await navigator.clipboard.writeText(profile.profile_url).catch(() => {});
    setCopiedId(profile.profile_id);
    setTimeout(() => setCopiedId((id) => (id === profile.profile_id ? null : id)), 1500);
    toast.success("Profile URL copied");
  };

  const saveEdit = (profile: SocialProfile) => {
    const trimmed = editUrl.trim();
    if (!trimmed) return;
    updateProfile.mutate(
      { profile_id: profile.profile_id, profile_url: trimmed },
      { onSuccess: () => setEditingId(null) },
    );
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-ink-500">
          {profiles.length ? `${profiles.length} social record${profiles.length === 1 ? "" : "s"}` : "No social profiles discovered yet"}
        </span>
        <Button
          type="button"
          size="sm"
          variant={profiles.length ? "secondary" : "primary"}
          loading={starting}
          icon={profiles.length ? <RefreshCw className="h-3.5 w-3.5" /> : <Sparkles className="h-3.5 w-3.5" />}
          onClick={() => void handleDiscover(profiles.length > 0)}
        >
          {profiles.length ? "Rediscover" : "Discover Socials"}
        </Button>
      </div>

      {isLoading ? (
        <div className="rounded-control border border-ink-200 bg-ink-50 px-3 py-2 text-xs text-ink-500">
          Loading social profiles…
        </div>
      ) : profiles.length > 0 ? (
        <div className="divide-y divide-ink-100 rounded-card border border-ink-200 bg-white">
          {profiles.map((p) => {
            const meta = SOCIAL_PLATFORM_META[p.platform] ?? { label: p.platform, short: p.platform.slice(0, 2).toUpperCase() };
            const href = safeUrl(p.profile_url);
            const isEditing = editingId === p.profile_id;

            return (
              <div key={p.profile_id} className="space-y-2 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex h-6 w-7 items-center justify-center rounded bg-brand-50 text-[11px] font-bold text-brand-700 ring-1 ring-brand-200">
                      {meta.short}
                    </span>
                    <span className="text-sm font-medium text-ink-800">{meta.label}</span>
                    {p.confidence_score > 0 && (
                      <Badge tone={p.confidence_score >= 85 ? "green" : p.confidence_score >= 60 ? "amber" : "slate"}>
                        {p.confidence_score}%
                      </Badge>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <Select
                      aria-label={`Verification status for ${meta.label}`}
                      value={p.verification_status}
                      onChange={(e) =>
                        updateProfile.mutate({
                          profile_id: p.profile_id,
                          verification_status: e.target.value as SocialVerificationStatus,
                        })
                      }
                      className="h-7 py-0 pl-2 pr-6 text-xs"
                    >
                      {SOCIAL_STATUSES.map((st) => (
                        <option key={st} value={st}>{st}</option>
                      ))}
                    </Select>
                    <Badge tone={STATUS_TONE[p.verification_status] ?? "slate"}>{p.verification_status}</Badge>
                  </div>
                </div>

                {isEditing ? (
                  <div className="flex items-center gap-1.5">
                    <Input
                      value={editUrl}
                      onChange={(e) => setEditUrl(e.target.value)}
                      placeholder="https://..."
                      className="h-8 text-xs"
                    />
                    <Button type="button" size="sm" variant="primary" icon={<Check className="h-3.5 w-3.5" />} onClick={() => saveEdit(p)}>
                      Save
                    </Button>
                    <Button type="button" size="sm" variant="ghost" icon={<X className="h-3.5 w-3.5" />} onClick={() => setEditingId(null)} />
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    {href ? (
                      <a
                        href={href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex max-w-full items-center gap-1 truncate text-brand-600 hover:underline"
                      >
                        <span className="truncate">{p.profile_url}</span>
                        <ExternalLink className="h-3 w-3 shrink-0" />
                      </a>
                    ) : (
                      <span className="text-ink-400">Not found</span>
                    )}

                    <div className="flex items-center gap-1">
                      {href && (
                        <button
                          type="button"
                          onClick={() => void handleCopy(p)}
                          title="Copy URL"
                          className="rounded p-1 text-ink-500 hover:bg-ink-100 hover:text-ink-800"
                        >
                          {copiedId === p.profile_id ? <Check className="h-3.5 w-3.5 text-success-600" /> : <Copy className="h-3.5 w-3.5" />}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => { setEditingId(p.profile_id); setEditUrl(p.profile_url); }}
                        title="Edit URL"
                        className="rounded p-1 text-ink-500 hover:bg-ink-100 hover:text-ink-800"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteProfile.mutate(p.profile_id)}
                        title="Remove profile"
                        className="rounded p-1 text-ink-500 hover:bg-danger-50 hover:text-danger-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
