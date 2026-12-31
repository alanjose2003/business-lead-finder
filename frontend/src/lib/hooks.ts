import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";

const UI_PREFIX = "blf_ui_";

/**
 * useState that survives leaving the page and coming back (kept in this browser tab only, for this sign-in).
 * Stored objects are merged over `initial`, so a field added later still has its default.
 */
export function usePersistedState<T>(key: string, initial: T): [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = sessionStorage.getItem(UI_PREFIX + key);
      if (raw === null) return initial;
      const saved = JSON.parse(raw) as T;
      return typeof initial === "object" && initial !== null && !Array.isArray(initial) && typeof saved === "object" && saved !== null ? { ...initial, ...saved } : saved;
    } catch { return initial; }
  });
  useEffect(() => {
    try { sessionStorage.setItem(UI_PREFIX + key, JSON.stringify(value)); } catch { /* storage full or blocked: just not remembered */ }
  }, [key, value]);
  return [value, setValue];
}

/** Forgets everything remembered by usePersistedState (on sign-out). */
export function clearPersistedUi() {
  try {
    Object.keys(sessionStorage).filter((k) => k.startsWith(UI_PREFIX)).forEach((k) => sessionStorage.removeItem(k));
  } catch { /* ignore */ }
}

export function useDebounced<T>(value: T, delayMs = 400): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(t);
  }, [value, delayMs]);
  return debounced;
}

/** Tailwind "md" breakpoint: true on tablets and up. */
export function useIsDesktop(): boolean {
  const query = "(min-width: 768px)";
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mql = window.matchMedia(query);
    const onChange = () => setMatches(mql.matches);
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, []);
  return matches;
}

/**
 * Lets one request through at a time. A button's loading state arrives a moment after the click,
 * so a fast double-click would otherwise send the same save twice.
 */
export function useLock() {
  const busy = useRef(false);
  return (run: (done: () => void) => void) => {
    if (busy.current) return;
    busy.current = true;
    run(() => { busy.current = false; });
  };
}
