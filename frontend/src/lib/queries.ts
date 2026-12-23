import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { api } from "./api";
import type { CategoryCatalog, Lead, Settings } from "./types";
import { showError } from "../components/ui";
import { humanize } from "./format";

/** One lead by id. Shared by the follow-up lists (prefetch on hover/click) and the Leads page, so opening a lead is instant. */
export function fetchLead(qc: QueryClient, id: string) {
  return qc.fetchQuery({ queryKey: ["lead", id], queryFn: () => api<Lead>("getLead", { business_id: id }), staleTime: 60_000 });
}
export function prefetchLead(qc: QueryClient, id: string) {
  void fetchLead(qc, id).catch(() => undefined);
}

export function useSettingsQuery() {
  return useQuery({ queryKey: ["settings"], queryFn: () => api<Settings>("getSettings") });
}

export function useRunNow() {
  const qc = useQueryClient();
  return useMutation({
    // configId: run exactly that search (Run Discovery in the Overview filter); none: the usual automatic choice
    mutationFn: (configId?: string) => api<{ queued: boolean; message: string }>("runNow", configId ? { config_id: configId } : undefined),
    onSuccess: (r) => {
      toast.success(r.message);
      qc.invalidateQueries({ queryKey: ["overview"] });
      qc.invalidateQueries({ queryKey: ["settings"] });
    },
    onError: showError,
  });
}

/** Stops a queued or running discovery run. Leads already saved are kept. */
export function useStopRun() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api<{ stopped: boolean; stopping: boolean; message: string }>("stopRun"),
    onSuccess: (r) => {
      toast.success(r.message);
      const refresh = () => { qc.invalidateQueries({ queryKey: ["overview"] }); qc.invalidateQueries({ queryKey: ["settings"] }); };
      refresh();
      setTimeout(refresh, 4000);
    },
    onError: showError,
  });
}

/** True for about two minutes after a successful Run now, so Stop shows before the job appears. */
export function useRecentlyQueued(queued: boolean) {
  const [at, setAt] = useState(0);
  useEffect(() => {
    if (!queued) return;
    setAt(Date.now());
    const t = setTimeout(() => setAt(0), 120_000);
    return () => clearTimeout(t);
  }, [queued]);
  return at > 0;
}

/** The 10 main categories and their subcategories (fixed list from the backend). */
export function useCategories() {
  return useQuery({
    queryKey: ["categories"],
    queryFn: () => api<CategoryCatalog>("listCategories"),
    staleTime: Infinity,
  });
}

/** Default lead statuses, available to every user (matches CONFIG.LEAD_STATUSES). */
export const DEFAULT_LEAD_STATUSES = [
  "NEW", "CONTACTED", "FOLLOW_UP", "INTERESTED", "NOT_INTERESTED", "CONVERTED", "INVALID",
];

export const MY_LEAD_STATUSES_KEY = ["my-lead-statuses"];

/** Custom status options that belong to the signed-in user only. */
export function useMyLeadStatuses() {
  return useQuery({
    queryKey: MY_LEAD_STATUSES_KEY,
    queryFn: () => api<string[]>("listMyLeadStatuses"),
  });
}

export type LeadStatusResponse = { status: string; statuses: string[] };

/**
 * Adds a custom status for the signed-in user and updates the cached list.
 * Errors are left on the mutation so the form can show them next to the input.
 */
export function useAddLeadStatus(onAdded?: (status: string) => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (status: string) => api<LeadStatusResponse>("addMyLeadStatus", { status }),
    onSuccess: (r) => {
      queryClient.setQueryData(MY_LEAD_STATUSES_KEY, r.statuses);
      toast.success(`${humanize(r.status)} added to your custom statuses.`);
      onAdded?.(r.status);
    },
  });
}

/**
 * Deletes one of the signed-in user's custom statuses and updates the cached list.
 * The server refuses while any lead has that status; the error is shown as a toast.
 */
export function useDeleteLeadStatus(onDeleted?: (status: string) => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (status: string) => api<LeadStatusResponse>("deleteMyLeadStatus", { status }),
    onSuccess: (r) => {
      queryClient.setQueryData(MY_LEAD_STATUSES_KEY, r.statuses);
      toast.success(`${humanize(r.status)} deleted.`);
      onDeleted?.(r.status);
    },
    onError: showError,
  });
}
