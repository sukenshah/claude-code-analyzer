"use client";

import { useEffect, useState } from "react";
import s from "./ScanSpinner.module.css";

/** Claude-Code-style spinner frames, played forwards then back. */
const GLYPHS = ["·", "✢", "✳", "✶", "✻", "✽"];
const FRAMES = [...GLYPHS, ...GLYPHS.slice(1, -1).reverse()];
export const SCAN_VERBS = [
  "Cooking…", "Ingesting…", "Synthesizing…", "Pondering…", "Tallying tokens…",
  "Reconciling…", "Untangling transcripts…", "Brewing insights…", "Crunching caches…", "Marinating…",
];

/** True when the user asked for reduced motion (false during SSR / first paint). */
export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(mq.matches);
    const on = () => setReduced(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return reduced;
}

/** Cycling glyph + the current whimsical verb. Static glyph and first verb under reduced motion. */
export function useScanSpinner(verbMs = 2500, frameMs = 130): { glyph: string; verb: string; reduced: boolean } {
  const reduced = usePrefersReducedMotion();
  const [frame, setFrame] = useState(0);
  const [verb, setVerb] = useState(0);
  useEffect(() => {
    if (reduced) return;
    const g = setInterval(() => setFrame((f) => (f + 1) % FRAMES.length), frameMs);
    const v = setInterval(() => setVerb((i) => (i + 1) % SCAN_VERBS.length), verbMs);
    return () => { clearInterval(g); clearInterval(v); };
  }, [reduced, verbMs, frameMs]);
  return reduced
    ? { glyph: GLYPHS[4]!, verb: SCAN_VERBS[0]!, reduced }
    : { glyph: FRAMES[frame]!, verb: SCAN_VERBS[verb]!, reduced };
}

/** Small inline spinner (glyph + verb), used next to the Refresh button while a re-scan runs. */
export function ScanSpinner() {
  const { glyph, verb, reduced } = useScanSpinner();
  return (
    <span className={s.inline} role="status" aria-live="polite">
      <span className={[s.glyph, !reduced && s.pulse].filter(Boolean).join(" ")} aria-hidden="true">{glyph}</span>
      <span className={s.verb}>{verb}</span>
    </span>
  );
}
