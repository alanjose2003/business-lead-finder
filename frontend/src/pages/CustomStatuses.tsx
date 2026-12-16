import { useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Plus, Tags, Trash2 } from "lucide-react";
import { api } from "../lib/api";
import { humanize } from "../lib/format";
import { DEFAULT_LEAD_STATUSES, MY_LEAD_STATUSES_KEY, useMyLeadStatuses } from "../lib/queries";
import {
  Button, Card, EmptyState, ErrorState, Field, Input, PageHeader, Skeleton, StatusBadge, showError,
} from "../components/ui";

type StatusResponse = { status: string; statuses: string[] };

const MAX_LENGTH = 40;

export default function CustomStatuses() {
  const queryClient = useQueryClient();
  const q = useMyLeadStatuses();
  const [name, setName] = useState("");

  // The server returns the updated list, so store it directly instead of reloading.
  const setList = (r: StatusResponse) => queryClient.setQueryData(MY_LEAD_STATUSES_KEY, r.statuses);

  const add = useMutation({
    mutationFn: (status: string) => api<StatusResponse>("addMyLeadStatus", { status }),
    onSuccess: (r) => {
      setList(r);
      setName("");
      toast.success(`${humanize(r.status)} added to your custom statuses.`);
    },
  });

  const remove = useMutation({
    mutationFn: (status: string) => api<StatusResponse>("deleteMyLeadStatus", { status }),
    onSuccess: (r) => {
      setList(r);
      toast.success(`${humanize(r.status)} deleted.`);
    },
    onError: showError,
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const value = name.trim();
    if (!value || add.isPending) return;
    add.mutate(value);
  }

  function onDelete(status: string) {
    if (remove.isPending) return;
    if (!window.confirm(`Delete the custom status "${humanize(status)}"?`)) return;
    remove.mutate(status);
  }

  const statuses = q.data ?? [];

  return (
    <>
      <PageHeader
        title="Custom Lead Statuses"
        description="Add your own statuses for the lead status dropdown. Only you see them as options. When you assign one to a lead, everyone can see it on that lead."
      />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="space-y-4">
          <Card title="Add a status">
            <form className="flex flex-col gap-3 sm:flex-row sm:items-start" onSubmit={onSubmit}>
              <div className="flex-1">
                <Field
                  label="Status name"
                  error={add.error?.message}
                  hint={`Letters, numbers, spaces and hyphens. Up to ${MAX_LENGTH} characters. Saved in capitals, for example "Meeting Scheduled" becomes MEETING_SCHEDULED.`}
                >
                  {(id) => (
                    <Input
                      id={id}
                      value={name}
                      onChange={(e) => { setName(e.target.value); if (add.isError) add.reset(); }}
                      placeholder="Example: Meeting Scheduled"
                      maxLength={MAX_LENGTH}
                      autoComplete="off"
                    />
                  )}
                </Field>
              </div>
              <Button
                type="submit"
                variant="primary"
                className="sm:mt-7"
                loading={add.isPending}
                disabled={!name.trim()}
                icon={<Plus className="h-4 w-4" />}
              >
                Add Status
              </Button>
            </form>
          </Card>

          <Card title="Your custom statuses">
            {q.isPending ? (
              <div className="space-y-2" aria-label="Loading your statuses">
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-2/3" />
              </div>
            ) : q.isError ? (
              <ErrorState error={q.error} onRetry={() => q.refetch()} />
            ) : statuses.length === 0 ? (
              <EmptyState
                icon={<Tags className="h-6 w-6" />}
                title="No custom statuses yet"
                message="Add one above and it will appear in the lead status dropdown on the Qualified Leads page."
              />
            ) : (
              <ul className="divide-y divide-slate-100">
                {statuses.map((s) => (
                  <li key={s} className="flex items-center justify-between gap-3 py-2.5">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-slate-800">{humanize(s)}</p>
                      <p className="truncate text-xs text-slate-500">{s}</p>
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => onDelete(s)}
                      loading={remove.isPending && remove.variables === s}
                      disabled={remove.isPending}
                      icon={<Trash2 className="h-4 w-4" />}
                      aria-label={`Delete ${humanize(s)}`}
                    >
                      Delete
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <Card title="Default statuses">
          <p className="mb-3 text-sm text-slate-500">
            Available to everyone. They can't be changed here, and you can't add a custom status with the same name.
          </p>
          <div className="flex flex-wrap gap-2">
            {DEFAULT_LEAD_STATUSES.map((s) => <StatusBadge key={s} value={s} />)}
          </div>
          <p className="mt-4 text-xs text-slate-500">
            You can't delete a custom status while it is assigned to a lead. Change those leads to another status first.
          </p>
        </Card>
      </div>
    </>
  );
}
