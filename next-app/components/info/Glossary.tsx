"use client";

import { useMemo, useState } from "react";
import { SearchInput } from "@/components/ui";
import s from "./Glossary.module.css";

export interface GlossaryTerm { term: string; html: string; text: string }

/** Searchable accordion. `html` is sanitised server-side (renderMarkdown). */
export function Glossary({ terms }: { terms: GlossaryTerm[] }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<Set<string>>(new Set());
  const shown = useMemo(() => {
    const n = q.trim().toLowerCase();
    return n ? terms.filter((t) => t.term.toLowerCase().includes(n) || t.text.toLowerCase().includes(n)) : terms;
  }, [q, terms]);
  const toggle = (t: string) => setOpen((o) => { const n = new Set(o); if (n.has(t)) n.delete(t); else n.add(t); return n; });
  const searching = q.trim() !== "";

  return (
    <div>
      <SearchInput className={s.search} placeholder="Search glossary…" aria-label="Search glossary" value={q} onChange={setQ} />
      {shown.map((t, i) => {
        const isOpen = searching || open.has(t.term);
        return (
          <div key={t.term} className={s.item}>
            <h3 className={s.h}>
              <button type="button" className={s.btn} aria-expanded={isOpen} aria-controls={`gl-${i}`} onClick={() => toggle(t.term)}>
                {t.term}<span className={s.sign} aria-hidden="true">{isOpen ? "−" : "+"}</span>
              </button>
            </h3>
            {isOpen && <div id={`gl-${i}`} className={s.body} dangerouslySetInnerHTML={{ __html: t.html }} />}
          </div>
        );
      })}
      <div className={s.count}>Showing {shown.length} of {terms.length} terms</div>
    </div>
  );
}
