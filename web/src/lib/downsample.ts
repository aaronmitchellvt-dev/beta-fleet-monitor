/**
 * Reduces a time series to at most ~maxPoints for charting. A chart can't show 5,800
 * points across 800 pixels anyway, and rendering them all is slow.
 *
 * Min/max bucketing: the series is split into buckets, and each bucket keeps its
 * lowest and highest point (in time order). Plain averaging or "every nth point"
 * would hide a short temperature spike; this keeps it, which matters for a safety
 * dashboard.
 */
export function downsampleMinMax<T>(points: T[], value: (p: T) => number, maxPoints: number): T[] {
  if (points.length <= maxPoints) return points;

  const buckets = Math.max(1, Math.floor(maxPoints / 2));
  const size = points.length / buckets;
  const out: T[] = [];

  for (let b = 0; b < buckets; b++) {
    const start = Math.floor(b * size);
    const end = Math.min(points.length, Math.floor((b + 1) * size));
    if (start >= end) continue;

    let minIdx = start;
    let maxIdx = start;
    for (let i = start + 1; i < end; i++) {
      if (value(points[i]) < value(points[minIdx])) minIdx = i;
      if (value(points[i]) > value(points[maxIdx])) maxIdx = i;
    }
    if (minIdx === maxIdx) out.push(points[minIdx]);
    else if (minIdx < maxIdx) out.push(points[minIdx], points[maxIdx]);
    else out.push(points[maxIdx], points[minIdx]);
  }
  return out;
}
