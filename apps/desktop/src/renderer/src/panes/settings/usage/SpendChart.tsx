import { useId, useState } from "react";
import { axisGutter, bucketLabel, niceScale, tickIndices } from "./chart-model";
import { useMeasuredWidth } from "./Charts";

export type SpendSeries = { key: string; label: string; color: string; values: readonly number[] };

/** The plot's box, as the mockup draws it: 680 wide inside a 16-padded card (the card's own width once
 *  measured, so a narrow pane draws every column), a 34 gutter for the axis, which widens for a label
 *  such as "$0.0005" that would otherwise run off the card. */
const H = 170, GUTTER = 34, B = 20, T = 6;

/**
 * Spend (or tokens) over time, one stacked column per bucket. Port of 25-usage's plot: hairline grid,
 * 4 px rounded data end on the top segment only, a 2 px gap between segments, 0.92 opacity at rest.
 *
 * A pointer over a column, or the keyboard stepper (a slider over the same columns), opens the
 * mockup's tooltip card with one row per series.
 */
export function SpendChart({ buckets, bucketKind, series, format, tickFormat, label }: {
  buckets: readonly number[];
  bucketKind: "day" | "week" | "month";
  series: readonly SpendSeries[];
  format: (n: number) => string;
  tickFormat: (n: number) => string;
  label: string;
}) {
  const [active, setActive] = useState(-1);
  const [W, plotRef] = useMeasuredWidth(680, 200);
  const n = buckets.length;
  const sums = buckets.map((_, i) => series.reduce((a, s) => a + (s.values[i] ?? 0), 0));
  const { max, ticks } = niceScale(Math.max(0, ...sums));
  const L = axisGutter(ticks.map(tickFormat), GUTTER);
  const bw = (W - L) / Math.max(1, n);
  const inner = Math.max(1, bw - 4);
  const y = (v: number) => T + (H - T - B) * (1 - v / max);
  const labelAt = new Set(tickIndices(n, bw));
  const sliderId = useId();

  const columns = buckets.map((_, i) => {
    const x = L + i * bw + 2;
    const op = i === active ? 1 : 0.92;
    const parts = series.map((s) => ({ s, v: Math.max(0, s.values[i] ?? 0) })).filter((p) => p.v > 0);
    let acc = 0;
    return parts.map(({ s, v }, k) => {
      const lower = y(acc), upper = y(acc + v);
      acc += v;
      const isTop = k === parts.length - 1;
      const height = lower - upper;
      // A segment too thin to survive its own gap is left out, as the mockup does for the top one.
      if (k > 0 && height <= 3) return null;
      const base = k === 0 ? lower : lower - 2;
      const r = isTop ? Math.min(4, (base - upper) / 2, inner / 2) : 0;
      return <path key={`${i}-${s.key}`} className="chart-bar" fill={s.color} opacity={op}
        d={`M${x},${base} V${upper + r} Q${x},${upper} ${x + r},${upper} H${x + inner - r} Q${x + inner},${upper} ${x + inner},${upper + r} V${base} Z`} />;
    });
  });

  /* The 148px card sits 8px left of its column, or right of it near the axis, and never leaves the
     plot: past its edge it pushed the whole page sideways while hovered. */
  const tipLeft = (i: number) => {
    const left = L + i * bw - 156;
    return Math.max(0, Math.min(W - 148, left >= 0 ? left : L + (i + 1) * bw + 8));
  };
  const dateText = (ts: number) => bucketKind === "day"
    ? new Date(ts).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })
    : bucketLabel(ts, bucketKind);

  const step = (to: number) => setActive(Math.max(0, Math.min(n - 1, to)));

  return (
    <div className="plot" ref={plotRef} onMouseLeave={() => setActive(-1)}>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}
        onMouseMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          const x = ((e.clientX - box.left) / box.width) * W;
          setActive(n === 0 ? -1 : Math.max(0, Math.min(n - 1, Math.floor((x - L) / bw))));
        }}>
        <g className="grid">
          {ticks.map((v) => (
            <g key={v}>
              <line x1={L} x2={W} y1={y(v)} y2={y(v)} />
              <text className="chart-tick" x={L - 6} y={y(v) + 4} textAnchor="end">{tickFormat(v)}</text>
            </g>
          ))}
        </g>
        {columns}
        {buckets.map((ts, i) => labelAt.has(i) && (
          <text key={ts} x={i === n - 1 ? L + i * bw + 2 + inner : L + i * bw + 2 + inner / 2} y={H - 4} textAnchor={i === n - 1 ? "end" : "middle"}>
            {bucketLabel(ts, bucketKind)}
          </text>
        ))}
      </svg>
      {n === 0 || max <= 0 || sums.every((s) => s === 0) ? null : (
        <div id={sliderId} role="slider" tabIndex={0} className="visually-hidden"
          aria-label="Chart, step through buckets" aria-valuemin={0} aria-valuemax={n - 1} aria-valuenow={Math.max(0, active)}
          aria-valuetext={active < 0 ? undefined : `${dateText(buckets[active]!)}: ${series.map((s) => `${s.label} ${format(s.values[active] ?? 0)}`).join(", ")}`}
          onFocus={() => { if (active < 0) setActive(n - 1); }} onBlur={() => setActive(-1)}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft") { e.preventDefault(); step(active - 1); }
            else if (e.key === "ArrowRight") { e.preventDefault(); step(active + 1); }
            else if (e.key === "Home") { e.preventDefault(); step(0); }
            else if (e.key === "End") { e.preventDefault(); step(n - 1); }
          }} />
      )}
      {active >= 0 && active < n && (
        <div className="tipc" style={{ left: tipLeft(active), top: y(max) + 2 }}>
          <div className="d">{dateText(buckets[active]!)}</div>
          {series.filter((s) => (s.values[active] ?? 0) > 0).map((s) => (
            <div key={s.key} className="r"><b style={{ background: s.color }} /><span>{s.label}</span><span>{format(s.values[active] ?? 0)}</span></div>
          ))}
        </div>
      )}
    </div>
  );
}
