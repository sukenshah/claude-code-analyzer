import type { CSSProperties, ReactNode } from "react";
import s from "./Card.module.css";

export interface CardProps {
  /** Card heading (rendered as h2, 15px/600). */
  title?: ReactNode;
  /** One muted line under the title. */
  subtitle?: ReactNode;
  /** Right side of the header: small muted text, a link, or a control. */
  meta?: ReactNode;
  /** Grid columns to span inside <Grid> (1–12). Collapses to full width under 1000px. */
  span?: number;
  /** Remove padding (e.g. a full-bleed table). */
  flush?: boolean;
  as?: "section" | "div" | "article";
  className?: string;
  style?: CSSProperties;
  "aria-label"?: string;
  children?: ReactNode;
}

export function Card({ title, subtitle, meta, span, flush, as: Tag = "section", className, style, children, ...rest }: CardProps) {
  const st: CSSProperties = { ...(span ? { gridColumn: `span ${span}` } : null), ...style };
  return (
    <Tag className={[s.card, flush && s.flush, className].filter(Boolean).join(" ")} style={st} aria-label={rest["aria-label"]}>
      {(title || meta) && (
        <div className={s.head}>
          <div>
            {title && <h2 className={s.title}>{title}</h2>}
            {subtitle && <p className={s.subtitle}>{subtitle}</p>}
          </div>
          {meta && <div className={s.meta}>{meta}</div>}
        </div>
      )}
      {children}
    </Tag>
  );
}

/** Thin horizontal rule between sections inside a card. */
export function CardDivider() {
  return <div className={s.divider} role="presentation" />;
}

/** 12-column grid, 16px gap. Children set their width with `span` (Card) or style gridColumn. */
export function Grid({ children, className, style }: { children: ReactNode; className?: string; style?: CSSProperties }) {
  return <div className={[s.grid, className].filter(Boolean).join(" ")} style={style}>{children}</div>;
}

/** Vertical stack of cards (16px gap); use inside a Grid cell to put several cards in one column. */
export function Stack({ children, span, style }: { children: ReactNode; span?: number; style?: CSSProperties }) {
  return <div className={s.stack} style={{ ...(span ? { gridColumn: `span ${span}` } : null), ...style }}>{children}</div>;
}
