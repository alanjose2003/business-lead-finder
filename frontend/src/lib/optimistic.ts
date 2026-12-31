import type { QueryClient, QueryKey } from "@tanstack/react-query";

/**
 * Screens change the moment a button is pressed; the server answers a second or two later. Each helper returns
 * an undo for when the server says no (the lists are then reloaded as well, in case part of it was saved).
 */
type Rows = { items: { business_id: string }[]; total: number };
const isRows = (d: unknown): d is Rows => Array.isArray((d as Rows | undefined)?.items);

async function change(qc: QueryClient, keys: QueryKey[], apply: (data: unknown) => unknown) {
  // An answer already on its way would put the old row back.
  await Promise.all(keys.map((queryKey) => qc.cancelQueries({ queryKey })));
  const before = keys.flatMap((queryKey) => qc.getQueriesData({ queryKey }));
  for (const queryKey of keys) qc.setQueriesData({ queryKey }, apply);
  return () => { for (const [key, data] of before) qc.setQueryData(key, data); };
}

/** Takes businesses out of every loaded page of these lists. */
export const dropRows = (qc: QueryClient, keys: QueryKey[], ids: string[]) =>
  change(qc, keys, (data) => {
    if (!isRows(data)) return data;
    const items = data.items.filter((i) => !ids.includes(i.business_id));
    return items.length === data.items.length ? data : { ...data, items, total: data.total - (data.items.length - items.length) };
  });

/** Changes one business where it is listed. */
export const patchRow = (qc: QueryClient, keys: QueryKey[], id: string, fields: Record<string, unknown>) =>
  change(qc, keys, (data) => isRows(data) ? { ...data, items: data.items.map((i) => (i.business_id === id ? { ...i, ...fields } : i)) } : data);

/** Reloads once the last of several quick changes has been answered, so a reload cannot bring a row back. */
export function reloadWhenIdle(qc: QueryClient, mutationKey: QueryKey, keys: QueryKey[]) {
  if (qc.isMutating({ mutationKey }) <= 1) for (const queryKey of keys) void qc.invalidateQueries({ queryKey });
}
