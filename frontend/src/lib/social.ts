import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ApiError, api, clearToken, getValidToken } from "./api";
import type {
  SocialBusiness,
  SocialPlatform,
  SocialProfile,
  SocialSummary,
  SocialTask,
  SocialVerificationStatus,
} from "./types";

export const SOCIAL_PLATFORM_META: Record<SocialPlatform, { label: string; short: string }> = {
  instagram: { label: "Instagram", short: "IG" },
  facebook: { label: "Facebook", short: "FB" },
  linkedin: { label: "LinkedIn", short: "IN" },
  youtube: { label: "YouTube", short: "YT" },
  tiktok: { label: "TikTok", short: "TT" },
  twitter: { label: "X (Twitter)", short: "X" },
  pinterest: { label: "Pinterest", short: "PI" },
};

export const SOCIAL_STATUSES: SocialVerificationStatus[] = [
  "Verified",
  "Needs Review",
  "Not Found",
  "Discovery Failed",
];

async function workerApi<T>(path: string, init?: { method?: "GET" | "POST"; body?: unknown }): Promise<T> {
  const token = getValidToken();
  if (!token) throw new ApiError("UNAUTHENTICATED", "Please sign in.");
  let res: Response;
  try {
    res = await fetch(`/api/social-discovery/${path}`, {
      method: init?.method ?? "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        ...(init?.body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
  } catch {
    throw new ApiError("NETWORK", "Cannot reach the social discovery proxy.");
  }

  let body: { ok: boolean; data?: T; error?: { code: string; message: string } };
  try {
    body = await res.json();
  } catch {
    throw new ApiError("BAD_RESPONSE", "Social discovery worker sent an unexpected response.");
  }
  if (!body.ok) {
    const code = body.error?.code ?? "SERVER_ERROR";
    if (code === "UNAUTHENTICATED") clearToken();
    throw new ApiError(code, body.error?.message ?? "Social discovery request failed.");
  }
  return body.data as T;
}

export function useSocialOverview() {
  return useQuery({
    queryKey: ["social", "overview"],
    queryFn: () => api<SocialSummary>("getSocialOverview"),
    refetchInterval: 10_000,
  });
}

export function useSocialBusinesses(params: {
  search?: string;
  website?: string;
  social_status?: string;
  page?: number;
  pageSize?: number;
}) {
  return useQuery({
    queryKey: ["social", "businesses", params],
    queryFn: () =>
      api<{ items: SocialBusiness[]; total: number; page: number; pageSize: number }>("listSocialBusinesses", params),
  });
}

export function useBusinessSocialProfiles(businessId: string | null | undefined) {
  return useQuery({
    queryKey: ["social", "profiles", businessId],
    queryFn: () => api<SocialProfile[]>("listSocialProfiles", { business_id: businessId }),
    enabled: Boolean(businessId),
  });
}

export function useWorkerTasks(enabled = true) {
  return useQuery({
    queryKey: ["social", "workerTasks"],
    queryFn: () => workerApi<{ tasks: SocialTask[]; stats: { queued: number; running: number; total: number } }>("tasks"),
    enabled,
    refetchInterval: (q) => {
      const active = q.state.data?.tasks?.some((t) => t.task_status === "Queued" || t.task_status === "Processing");
      return active ? 2500 : 10_000;
    },
    retry: false,
  });
}

export type WorkerBusinessPayload = {
  business_id: string;
  business_name: string;
  category?: string;
  location?: string;
  city?: string;
  address?: string;
  website_url?: string;
  phone?: string;
};

/** Starts discovery for one business via the worker/serverless endpoint and saves task + inline results to Sheets. */
export async function startDiscoveryForBusiness(business: WorkerBusinessPayload, force = false) {
  const res = await workerApi<{ task: SocialTask; deduplicated: boolean; profiles?: Partial<SocialProfile>[] }>("start", {
    method: "POST",
    body: { business, force },
  });
  await api("updateSocialTask", res.task).catch(() => {});
  if (Array.isArray(res.profiles) && res.profiles.length > 0) {
    await api("upsertSocialProfiles", {
      business_id: business.business_id,
      business_name: business.business_name,
      profiles: res.profiles,
    });
  }
  return res;
}

/** Starts bulk discovery via the worker/serverless endpoint and saves queued/completed tasks + inline results to Sheets. */
export async function startBulkDiscovery(businesses: WorkerBusinessPayload[], force = false) {
  const res = await workerApi<{
    accepted: SocialTask[];
    skipped: { business_id: string }[];
    results?: Record<string, Partial<SocialProfile>[]>;
  }>("bulk", {
    method: "POST",
    body: { businesses, force },
  });
  await Promise.all(res.accepted.map((t) => api("updateSocialTask", t).catch(() => {})));
  if (res.results) {
    const names = new Map(businesses.map((b) => [b.business_id, b.business_name]));
    await Promise.all(
      Object.entries(res.results)
        .filter(([, profs]) => Array.isArray(profs) && profs.length > 0)
        .map(([bid, profs]) =>
          api("upsertSocialProfiles", {
            business_id: bid,
            business_name: names.get(bid) || "",
            profiles: profs,
          }).catch(() => {}),
        ),
    );
  }
  return res;
}

/** Syncs a completed worker task's discovered profiles back into Apps Script Google Sheets. */
export async function syncWorkerBusinessResults(task: SocialTask, businessName: string) {
  await api("updateSocialTask", task).catch(() => {});
  if (task.task_status === "Completed") {
    const res = await workerApi<{ business_id: string; profiles: Partial<SocialProfile>[] }>(`results/${encodeURIComponent(task.business_id)}`);
    if (res.profiles.length) {
      await api("upsertSocialProfiles", {
        business_id: task.business_id,
        business_name: businessName,
        profiles: res.profiles,
      });
    }
  }
}

export function useSocialMutations() {
  const qc = useQueryClient();
  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ["social"] });
  };

  const updateProfile = useMutation({
    mutationFn: (patch: { profile_id: string; profile_url?: string; verification_status?: SocialVerificationStatus }) =>
      api<SocialProfile>("updateSocialProfile", patch),
    onSuccess: () => {
      invalidate();
      toast.success("Social profile updated");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const deleteProfile = useMutation({
    mutationFn: (profile_id: string) => api("deleteSocialProfile", { profile_id }),
    onSuccess: () => {
      invalidate();
      toast.success("Social profile removed");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const cancelTask = useMutation({
    mutationFn: async (taskId: string) => {
      const res = await workerApi<{ task: SocialTask }>(`cancel/${encodeURIComponent(taskId)}`, { method: "POST" });
      await api("updateSocialTask", res.task).catch(() => {});
      return res.task;
    },
    onSuccess: () => {
      invalidate();
      toast.success("Task cancelled");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return { updateProfile, deleteProfile, cancelTask, invalidate };
}
