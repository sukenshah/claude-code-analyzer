"use client";

import { useEffect, useRef, useState } from "react";

const EVENT = "analyzer:refreshed";
let refreshGeneration = 0;

/** Module-level count of completed refreshes; use to key shared caches. */
export function getRefreshGeneration(): number {
  return refreshGeneration;
}

/** Tell every mounted view that the cache was re-scanned (called by RefreshControl). */
export function notifyRefreshed(): void {
  refreshGeneration++;
  window.dispatchEvent(new Event(EVENT));
}

/**
 * A counter that bumps after each cache refresh. Put it in a data-fetching effect's deps so the view reloads:
 *   const refreshKey = useRefreshKey();
 *   useEffect(() => { load(); }, [refreshKey]);
 */
export function useRefreshKey(): number {
  const [key, setKey] = useState(0);
  useEffect(() => {
    const on = () => setKey((k) => k + 1);
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);
  return key;
}

/** Generic fetch-on-mount hook: refetches when `url` changes or after a cache refresh. */
export function useApi<T>(url: string | null): { data: T | null; error: string | null; loading: boolean } {
  const refreshKey = useRefreshKey();
  const [state, setState] = useState<{ data: T | null; error: string | null; loading: boolean }>({ data: null, error: null, loading: true });
  const lastUrl = useRef(url);
  useEffect(() => {
    if (!url) return;
    let alive = true;
    // Keep stale data across refresh bumps, but drop it when the url (filters) changed.
    const urlChanged = lastUrl.current !== url;
    lastUrl.current = url;
    setState((s) => (urlChanged ? { data: null, error: null, loading: true } : { ...s, loading: true }));
    fetch(url)
      .then(async (r) => {
        if (!r.ok) throw new Error(`${r.status} ${r.statusText}`);
        return r.json() as Promise<T>;
      })
      .then((data) => { if (alive) setState({ data, error: null, loading: false }); })
      .catch((e) => { if (alive) setState({ data: null, error: String(e), loading: false }); });
    return () => { alive = false; };
  }, [url, refreshKey]);
  return state;
}
