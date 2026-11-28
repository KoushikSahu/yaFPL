// Pure geometry for the error chart. Maps data values to SVG coordinates.

type Box = { width: number; height: number; left: number; right: number; top: number; bottom: number };
type Chart = { x: (v: number) => number; y: (v: number) => number; yTicks: number[] };

// Smallest of 1, 2, 2.5, 5, 10 (times a power of ten) that is at least v. Needs v > 0.
function niceAtLeast(v: number): number {
  const exp = 10 ** Math.floor(Math.log10(v));
  const f = v / exp;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * exp;
}

// Y axis runs from 0 to a whole number of ticks. Ticks are about four steps apart.
// The domain never has zero height, so a flat or all-zero series still maps to finite points.
export function buildChart(xs: number[], ys: number[], box: Box): Chart {
  const xMin = Math.min(...xs);
  const xMax = Math.max(...xs);
  const maxY = Math.max(0, ...ys);
  const step = maxY > 0 ? niceAtLeast(maxY / 4) : 1;
  const count = Math.max(1, Math.ceil(maxY / step));
  const yTop = count * step;
  const yTicks = Array.from({ length: count + 1 }, (_, k) => +(k * step).toFixed(6));

  return {
    x: (v) => (xMax === xMin ? (box.left + box.right) / 2 : box.left + ((v - xMin) / (xMax - xMin)) * (box.right - box.left)),
    y: (v) => box.bottom - (v / yTop) * (box.bottom - box.top),
    yTicks,
  };
}

// SVG path through the points. One point gives a move only, so draw dots for single values.
export function linePath(pts: [number, number][]): string {
  return pts.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
}
