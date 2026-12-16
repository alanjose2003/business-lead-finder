import { useMutation, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "./api";
import type { CategoryCatalog, Settings } from "./types";
import { showError } from "../components/ui";

export function useSettingsQuery() {
  return useQuery({ queryKey: ["settings"], queryFn: () => api<Settings>("getSettings") });
}

export function useRunNow() {
  return useMutation({
    mutationFn: () => api<{ queued: boolean; message: string }>("runNow"),
    onSuccess: (r) => toast.success(r.message),
    onError: showError,
  });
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
