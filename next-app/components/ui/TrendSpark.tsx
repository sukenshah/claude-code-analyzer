import s from "./TrendSpark.module.css";

export interface TrendSparkProps {
  values: number[];
  height?: number;
  label: string;
  /** Three captions under the chart: start, middle, end (e.g. dates and an average). */
  captions?: [string, string, string];
}

/** Area sparkline in accent colours, stretches to its container width. */
export function TrendSpark({ values, height = 64, label, captions }: TrendSparkProps) {
  const W = 300;
  const max = Math.max(0, ...values);
  const n = values.length;
  const pts = values.map((v, i) => {
    const x = n > 1 ? (i / (n - 1)) * W : W / 2;
    const y = max > 0 ? height - 2 - (v / max) * (height - 6) : height - 2;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  return (
    <div>
      <svg className={s.svg} viewBox={`0 0 ${W} ${height}`} height={height} preserveAspectRatio="none" role="img" aria-label={label}>
        {n > 0 && <polygon className={s.area} points={`0,${height} ${pts.join(" ")} ${W},${height}`} />}
        {n > 0 && <polyline className={s.line} points={pts.join(" ")} />}
      </svg>
      {captions && <div className={s.axis}><span>{captions[0]}</span><span>{captions[1]}</span><span>{captions[2]}</span></div>}
    </div>
  );
}
