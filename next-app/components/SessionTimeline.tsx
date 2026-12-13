"use client";

import { useState } from "react";
import type { TimelineEvent, TimelineEventKind } from "@/lib/types";

const COLLAPSED_COUNT = 12;

const KIND: Record<TimelineEventKind, { icon: string; label: string }> = {
  recap: { icon: "★", label: "Recap" },
  title: { icon: "T", label: "Title" },
  custom_title: { icon: "T", label: "Custom title" },
  agent_name: { icon: "@", label: "Agent name" },
  compaction: { icon: "⇣", label: "Compaction" },
  prompt: { icon: "›", label: "Prompt" },
  segment: { icon: "↻", label: "Process start" },
};

function rel(ts: string, start: number | null): string {
  const t = Date.parse(ts);
  if (start === null || Number.isNaN(t)) return ts.slice(11, 19);
  const s = Math.max(0, Math.round((t - start) / 1000));
  if (s < 60) return `+${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `+${m}m ${s % 60}s`;
  const h = Math.floor(m / 60);
  if (h < 24) return `+${h}h ${m % 60}m`;
  return `+${Math.floor(h / 24)}d ${h % 24}h`;
}

function detail(ev: TimelineEvent): string {
  switch (ev.kind) {
    case "compaction":
      return `${ev.trigger ?? "auto"} · ${((ev.preTokens ?? 0) / 1000).toFixed(1)}K → ${((ev.postTokens ?? 0) / 1000).toFixed(1)}K tokens`;
    case "segment":
      return "Claude Code process started or resumed";
    case "prompt":
      return ev.text || "(no text)";
    default:
      return ev.text ?? "";
  }
}

export function SessionTimeline({ events, startTs }: { events: TimelineEvent[]; startTs?: string | null }) {
  const [expanded, setExpanded] = useState(false);
  const [showPrompts, setShowPrompts] = useState(true);
  if (events.length === 0) return null;

  const first = events.find((e) => e.ts && !Number.isNaN(Date.parse(e.ts)));
  const base = startTs && !Number.isNaN(Date.parse(startTs)) ? Date.parse(startTs) : first ? Date.parse(first.ts) : null;
  const promptCount = events.filter((e) => e.kind === "prompt").length;
  const visible = showPrompts ? events : events.filter((e) => e.kind !== "prompt");
  const shown = expanded ? visible : visible.slice(0, COLLAPSED_COUNT);

  return (
    <section className="card">
      <div className="section-header">
        <h2>Session story <span className="search-count">({events.length} events, {promptCount} prompts)</span></h2>
        <div className="sort-buttons">
          <button className={`btn-sort ${showPrompts ? "active" : ""}`} onClick={() => setShowPrompts((v) => !v)}>Prompts</button>
        </div>
      </div>
      <ol className="story-timeline">
        {shown.map((ev, i) => (
          <li key={i} className={`story-item story-${ev.kind}`}>
            <span className="story-dot" aria-hidden="true">{KIND[ev.kind].icon}</span>
            <div className="story-body">
              <div className="story-head">
                <span className="badge">{KIND[ev.kind].label}</span>
                {ev.kind === "prompt" && ev.origin && ev.origin !== "human" && <span className="badge">{ev.origin}</span>}
                <span className="mono story-time" title={ev.ts}>{rel(ev.ts, base)}</span>
              </div>
              {detail(ev) && <div className="story-text">{detail(ev)}</div>}
            </div>
          </li>
        ))}
      </ol>
      {visible.length > COLLAPSED_COUNT && (
        <button className="btn-sort" onClick={() => setExpanded((v) => !v)}>
          {expanded ? "Show fewer" : `Show all ${visible.length}`}
        </button>
      )}
    </section>
  );
}
