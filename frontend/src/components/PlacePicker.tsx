import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2, MapPin, Search } from "lucide-react";
import clsx from "clsx";
import { api } from "../lib/api";
import type { PlaceOption } from "../lib/types";
import { useDebounced } from "../lib/hooks";
import { Badge, Input } from "./ui";

export const PLACE_TYPE_LABELS: Record<PlaceOption["type"], string> = {
  city: "City / town",
  suburb: "Area",
  district: "Area",
  county: "District",
  state: "Whole state",
};

/**
 * Type-to-search over every place in OpenStreetMap (via the backend, which
 * holds the Geoapify key). Calls onPick with the chosen place.
 */
export function PlacePicker({ onPick, pickedIds = [], placeholder = "Type any city, town, area, district or state in the world…", autoFocus }: {
  onPick: (place: PlaceOption) => void; pickedIds?: string[]; placeholder?: string; autoFocus?: boolean;
}) {
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const wrapRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const query = useDebounced(text.trim(), 500);

  const q = useQuery({
    queryKey: ["places", query.toLowerCase()],
    queryFn: () => api<PlaceOption[]>("searchPlaces", { text: query }),
    enabled: query.length >= 3,
    staleTime: Infinity,
    retry: false,
  });
  const options = (q.data ?? []).filter(o => !pickedIds.includes(o.place_id));

  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    const onDown = (e: MouseEvent) => { if (!wrapRef.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, []);

  const pick = (o: PlaceOption) => { onPick(o); setText(""); setOpen(false); };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setOpen(true); setActive(a => Math.min(a + 1, options.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive(a => Math.max(a - 1, 0)); }
    else if (e.key === "Enter") { e.preventDefault(); if (open && options[active]) pick(options[active]); }
    else if (e.key === "Escape" && open) { e.stopPropagation(); setOpen(false); }   // closes just the list, not a popup around it
  };

  const waiting = text.trim().length >= 3 && (text.trim() !== query || q.isFetching);
  const showList = open && text.trim().length >= 3;

  return (
    <div ref={wrapRef} className="relative">
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
      <Input
        className="pl-9 pr-9"
        value={text}
        placeholder={placeholder}
        autoFocus={autoFocus}
        onChange={e => { setText(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
        role="combobox"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-label="Search for a place"
      />
      {waiting && <Loader2 className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-ink-400" />}

      {showList && (
        <ul id={listId} role="listbox" className="absolute z-10 mt-1 max-h-72 w-full overflow-y-auto rounded-control border border-ink-200 bg-white py-1 shadow-pop">
          {waiting && options.length === 0 ? (
            <li className="px-3 py-2 text-sm text-ink-500">Searching…</li>
          ) : q.isError ? (
            <li className="px-3 py-2 text-sm text-danger-600">{q.error instanceof Error ? q.error.message : "Search failed."}</li>
          ) : options.length === 0 ? (
            <li className="px-3 py-2 text-sm text-ink-500">No places found. Check the spelling, or type the location yourself below.</li>
          ) : options.map((o, i) => (
            <li
              key={o.place_id}
              role="option"
              aria-selected={i === active}
              onMouseDown={e => { e.preventDefault(); pick(o); }}
              onMouseEnter={() => setActive(i)}
              className={clsx("flex cursor-pointer items-start gap-2 px-3 py-2 text-sm", i === active && "bg-brand-50")}
            >
              <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-ink-400" />
              <span className="min-w-0 flex-1">
                <span className="block font-medium text-ink-800">{o.name}</span>
                <span className="block truncate text-xs text-ink-500">{o.label}</span>
              </span>
              <Badge className="shrink-0">{PLACE_TYPE_LABELS[o.type] ?? o.type}</Badge>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
