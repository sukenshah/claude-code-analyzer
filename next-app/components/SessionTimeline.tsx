"use client";

import { useState } from "react";
import { Card, Badge } from "@/components/ui";
import s from "./SessionTimeline.module.css";
import { formatPromptText } from "@/lib/formatPromptText";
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
      return formatPromptText(ev.text) || "(no text)";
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
    <Card
      title="Session story"
      subtitle={`${events.length} events, ${promptCount} prompts`}
      meta={<div className={s.tools}><button type="button" aria-pressed={showPrompts} className={`${s.toggle} ${showPrompts ? s.on : ""}`} onClick={() => setShowPrompts((v) => !v)}>Prompts</button></div>}
    >
      <ol className={s.list}>
        {shown.map((ev, i) => (
          <li key={i} className={`${s.item} ${s[ev.kind] ?? ""}`}>
            <span className={s.dot} aria-hidden="true">{KIND[ev.kind].icon}</span>
            <div className={s.body}>
              <div className={s.head}>
                <Badge>{KIND[ev.kind].label}</Badge>
                {ev.kind === "prompt" && ev.origin && ev.origin !== "human" && <Badge tone="accent">{ev.origin}</Badge>}
                <span className={s.time} title={ev.ts}>{rel(ev.ts, base)}</span>
              </div>
              {detail(ev) && <div className={s.text}>{detail(ev)}</div>}
            </div>
          </li>
        ))}
      </ol>
      {visible.length > COLLAPSED_COUNT && (
        <button type="button" className={s.more} onClick={() => setExpanded((v) => !v)}>
          {expanded ? "Show fewer" : `Show all ${visible.length}`}
        </button>
      )}
    </Card>
  );
}
