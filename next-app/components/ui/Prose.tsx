import type { ElementType } from "react";
import s from "./Prose.module.css";

/** Rendered markdown/HTML body (plans, README, memories). `html` must come from `renderMarkdown` (already sanitised). */
export function Prose({ html, as: Tag = "div", className }: { html: string; as?: ElementType; className?: string }) {
  return <Tag className={[s.prose, className].filter(Boolean).join(" ")} dangerouslySetInnerHTML={{ __html: html }} />;
}
