import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Trash2 } from "lucide-react";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { Button, Dialog, showError } from "./ui";
import { dropRows, reloadWhenIdle } from "../lib/optimistic";

type Item = { business_id: string; business_name: string };

/** Ticking and deleting rows of the Review Required and With Websites lists (the same pattern as the leads list). */
export function useDeleteBusinesses(pageItems: Item[], onDeleted: () => void) {
  const queryClient = useQueryClient();
  const { can } = useAuth();
  const canDelete = can("EDIT_LEADS");
  // id -> name, so the confirmation can name them. Kept across pages.
  const [picked, setPicked] = useState<Record<string, string>>({});
  // What the confirmation is about: the ticked rows, or the one row whose Delete button was pressed.
  const [asking, setAsking] = useState<Record<string, string> | null>(null);
  const pickedIds = Object.keys(picked);
  const askedIds = Object.keys(asking ?? {});
  const allOnPage = pageItems.length > 0 && pageItems.every((i) => picked[i.business_id] !== undefined);

  const toggle = (item: Item) => setPicked((prev) => {
    const next = { ...prev };
    if (next[item.business_id] !== undefined) delete next[item.business_id];
    else next[item.business_id] = item.business_name;
    return next;
  });
  const togglePage = () => setPicked((prev) => {
    const next = { ...prev };
    for (const i of pageItems) { if (allOnPage) delete next[i.business_id]; else next[i.business_id] = i.business_name; }
    return next;
  });

  const remove = useMutation({
    mutationKey: ["delete-businesses"],
    mutationFn: (ids: string[]) => api<{ deleted: number }>("deleteBusinesses", { business_ids: ids }),
    // The rows and the confirmation go at once; they come back if the server refuses.
    onMutate: async (ids) => {
      setPicked((prev) => Object.fromEntries(Object.entries(prev).filter(([id]) => !ids.includes(id))));
      setAsking(null);
      return { undo: await dropRows(queryClient, [["review"], ["websites"]], ids) };
    },
    onSuccess: (r) => { toast.success(`Deleted ${r.deleted} business${r.deleted === 1 ? "" : "es"}.`); onDeleted(); },
    onError: (e, _ids, context) => { context?.undo(); showError(e); },
    onSettled: () => reloadWhenIdle(queryClient, ["delete-businesses"], [["review"], ["websites"], ["overview"]]),
  });

  const checkbox = (checked: boolean, onChange: () => void, label: string) => canDelete && (
    <input type="checkbox" checked={checked} onChange={onChange} aria-label={label} className="h-4 w-4 shrink-0 cursor-pointer accent-gold-400" />
  );

  return {
    canDelete,
    box: (item: Item) => checkbox(picked[item.business_id] !== undefined, () => toggle(item), `Select ${item.business_name}`),
    pageBox: checkbox(allOnPage, togglePage, "Select all on this page"),
    ask: (item: Item) => setAsking({ [item.business_id]: item.business_name }),
    bar: canDelete && pickedIds.length > 0 && (
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-control border border-brand-200 bg-brand-50 px-3 py-2 text-sm">
        <span className="font-medium text-brand-900">{pickedIds.length} selected</span>
        <div className="flex gap-2">
          <Button size="sm" variant="ghost" onClick={() => setPicked({})}>Clear Selection</Button>
          <Button size="sm" variant="danger" icon={<Trash2 className="h-3.5 w-3.5" />} onClick={() => setAsking(picked)}>Delete Selected</Button>
        </div>
      </div>
    ),
    dialog: (
      <Dialog open={asking !== null} onClose={() => setAsking(null)} size="sm"
        title={`Delete ${askedIds.length} business${askedIds.length === 1 ? "" : "es"}?`}
        footer={<>
          <Button variant="secondary" onClick={() => setAsking(null)}>Cancel</Button>
          <Button variant="danger" icon={<Trash2 className="h-4 w-4" />} onClick={() => remove.mutate(askedIds)}>Delete</Button>
        </>}>
        <p className="text-sm text-ink-700">
          This cannot be undone. A later search can find {askedIds.length === 1 ? "this business" : "these businesses"} again.
        </p>
        <ul className="mt-3 max-h-40 list-inside list-disc overflow-y-auto text-sm text-ink-600">
          {askedIds.slice(0, 8).map((id) => <li key={id}>{asking?.[id]}</li>)}
        </ul>
        {askedIds.length > 8 && <p className="mt-1 text-xs text-ink-500">and {askedIds.length - 8} more</p>}
      </Dialog>
    ),
  };
}
