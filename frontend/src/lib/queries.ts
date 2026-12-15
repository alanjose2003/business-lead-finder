import { useMutation, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "./api";
import type { Settings } from "./types";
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
