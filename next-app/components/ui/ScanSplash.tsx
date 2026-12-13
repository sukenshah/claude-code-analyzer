"use client";

import { useEffect, useRef, useState } from "react";
import { notifyRefreshed } from "@/hooks/useRefresh";
import { useScanSpinner } from "./ScanSpinner";
import s from "./ScanSplash.module.css";

interface ScanStatus {
  phase: "idle" | "discovering" | "parsing" | "aggregating" | "done";
  total: number;
  done: number;
  currentProject: string | null;
  startedAt: number | null;
  ready: boolean;
  error: string | null;
}

const POLL_MS = 500;
/** Do not flash the splash for a warm-cache start that becomes ready almost at once. */
const GRACE_MS = 350;
const FADE_MS = 400;

const fmt = (n: number) => n.toLocaleString("en-US");

/**
 * First-run splash. Polls /api/scan-status until the first scan finishes, shows scan progress meanwhile, then
 * fades out and tells every view to reload (notifyRefreshed). Renders nothing once the data is ready.
 */
export function ScanSplash() {
  const [status, setStatus] = useState<ScanStatus | null>(null);
  const [stage, setStage] = useState<"pending" | "shown" | "fading" | "gone">("pending");
  const [now, setNow] = useState(() => Date.now());
  const stageRef = useRef(stage);
  stageRef.current = stage;
  const { glyph, verb, reduced } = useScanSpinner();

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const t0 = Date.now();
    const poll = async () => {
      let next: ScanStatus | null = null;
      try {
        const r = await fetch("/api/scan-status", { cache: "no-store" });
        if (r.ok) next = (await r.json()) as ScanStatus;
      } catch { /* server busy or restarting: keep polling */ }
      if (!alive) return;
      if (next) setStatus(next);
      if (next?.ready) {
        if (stageRef.current === "pending") { setStage("gone"); return; }
        setStage("fading");
        notifyRefreshed();
        setTimeout(() => alive && setStage("gone"), reduced ? 0 : FADE_MS);
        return;
      }
      if (stageRef.current === "pending" && Date.now() - t0 >= GRACE_MS) setStage("shown");
      timer = setTimeout(poll, POLL_MS);
    };
    poll();
    // Reveal after the grace period even if the first poll is slow.
    const grace = setTimeout(() => alive && setStage((st) => (st === "pending" ? "shown" : st)), GRACE_MS);
    return () => { alive = false; clearTimeout(timer); clearTimeout(grace); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (stage !== "shown") return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [stage]);

  if (stage === "pending" || stage === "gone") return null;

  const parsing = status?.phase === "parsing" && status.total > 0;
  const pct = parsing ? Math.min(100, Math.round((status!.done / status!.total) * 100)) : 0;
  const started = status?.startedAt ?? now;
  const elapsed = Math.max(0, Math.floor((now - started) / 1000));
  const phaseLabel = status?.error ? "Scan failed" : status?.phase === "aggregating" ? "Aggregating results" : parsing ? "Reading session logs" : "Looking for session logs";

  return (
    <div className={[s.overlay, stage === "fading" && s.fading].filter(Boolean).join(" ")}>
      <div className={s.card} role="status" aria-live="polite" aria-busy={stage === "shown"}>
        <div className={s.logo}>
          <svg className={s.logoIcon} width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M4 19V5M10 19V9M16 19v-6M22 19H2" /></svg>
          <span className={s.logoText}>Usage Analyzer</span>
        </div>
        <div className={s.spin} aria-hidden="true">
          <span className={[s.glyph, !reduced && s.pulse].filter(Boolean).join(" ")}>{glyph}</span>
          <span className={s.verb}>{verb}</span>
          <span className={s.elapsed}>{elapsed}s</span>
        </div>
        <span className={s.sr}>{phaseLabel}</span>
        <div
          className={[s.track, !parsing && !status?.error && s.indeterminate].filter(Boolean).join(" ")}
          role="progressbar"
          aria-label="First scan progress"
          aria-valuemin={0}
          aria-valuemax={parsing ? status!.total : undefined}
          aria-valuenow={parsing ? status!.done : undefined}
        >
          <div className={s.fill} style={parsing ? { width: `${pct}%` } : undefined} />
        </div>
        <div className={s.counts}>
          {status?.error
            ? `Scan failed: ${status.error}`
            : parsing
              ? <>{fmt(status!.done)} / {fmt(status!.total)} files{status!.currentProject ? ` · ${status!.currentProject}` : ""}</>
              : phaseLabel + "…"}
        </div>
        <p className={s.note}>First scan reads your local ~/.claude logs. Nothing leaves your machine.</p>
      </div>
    </div>
  );
}
