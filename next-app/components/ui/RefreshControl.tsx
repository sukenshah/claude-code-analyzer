"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { PLANS, usePlan, type PlanId } from "@/hooks/usePlan";
import { notifyRefreshed } from "@/hooks/useRefresh";
import { Segmented } from "./Segmented";
import { ScanSpinner } from "./ScanSpinner";
import s from "./RefreshControl.module.css";

type Interval = 0 | 120 | 300 | 600;
const AUTO_KEY = "claude-auto-refresh";
/** Time of the last successful refresh in this tab; null until one happens (the cache was warmed on first load). */
let lastScan: number | null = null;

function ago(ms: number): string {
  const sec = Math.max(0, Math.round(ms / 1000));
  if (sec < 60) return "just now";
  if (sec < 3600) return `${Math.floor(sec / 60)} min ago`;
  return `${Math.floor(sec / 3600)} h ago`;
}

/**
 * "scanned N min ago" + Refresh button (re-scans JSONL via POST /api/refresh, then notifies every view through
 * useRefreshKey) + a popover with the pricing plan and auto-refresh interval. Lives in PageHeader.
 */
export function RefreshControl() {
  const { plan, setPlanId } = usePlan();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [failed, setFailed] = useState(false);
  const [auto, setAuto] = useState<Interval>(0);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const v = Number(localStorage.getItem(AUTO_KEY));
    if (v === 120 || v === 300 || v === 600) setAuto(v);
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  const refresh = useCallback(async () => {
    setBusy(true);
    try {
      const res = await fetch("/api/refresh", { method: "POST" });
      if (!res.ok) throw new Error(String(res.status));
      const body = (await res.json().catch(() => ({}))) as { scannedAt?: number };
      lastScan = typeof body.scannedAt === "number" ? body.scannedAt : Date.now();
      setNow(Date.now());
      setFailed(false);
      notifyRefreshed();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    if (auto === 0) return;
    const t = setInterval(refresh, auto * 1000);
    return () => clearInterval(t);
  }, [auto, refresh]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);

  function changeAuto(v: Interval) {
    setAuto(v);
    localStorage.setItem(AUTO_KEY, String(v));
  }

  return (
    <div className={s.wrap} ref={ref}>
      {busy ? <ScanSpinner /> : (
        <span className={s.ago} suppressHydrationWarning role={failed ? "alert" : undefined}>
          {failed ? "Refresh failed · " : ""}{lastScan === null ? "not refreshed this session" : `scanned ${ago(now - lastScan)}`}{auto ? ` · auto ${auto / 60}m` : ""}
        </span>
      )}
      <span className={s.split}>
        <button type="button" className={s.primary} onClick={refresh} disabled={busy}>{busy ? "Refreshing…" : "Refresh"}</button>
        <button type="button" className={s.more} onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-label="Refresh and pricing settings" title="Refresh and pricing settings">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
        </button>
      </span>
      {open && (
        <div className={s.popover} role="dialog" aria-label="Refresh settings">
          <label className={s.field}>
            Pricing plan
            <select className={s.select} value={plan.id} onChange={(e) => setPlanId(e.target.value as PlanId)}>
              {PLANS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
          </label>
          <div className={s.field}>
            Auto-refresh
            <Segmented<Interval>
              aria-label="Auto-refresh interval"
              size="small"
              value={auto}
              onChange={changeAuto}
              options={[{ value: 0, label: "Manual" }, { value: 120, label: "2m" }, { value: 300, label: "5m" }, { value: 600, label: "10m" }]}
            />
          </div>
        </div>
      )}
    </div>
  );
}
