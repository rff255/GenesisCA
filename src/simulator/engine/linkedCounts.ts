// The counting of LINKED INDICATORS, for the cells of the grid and for agents. Pure: which
// entities there are, what they hold and where they are comes from the worker.
//
// `countLinked` mirrors `buildLinkedIndicatorCode` in `compiler/compile.ts`, which the JS step
// of the cells runs instead: keep the two in sync.

type Numbers = { readonly [i: number]: number };

export interface CountedAs {
  attrType?: string;
  aggregation?: string;
  binCount?: number;
  tagOptions?: string[];
}

/** Entities 0..n-1. `has`: does this one count (null: all do)? A cell or agent that does not
 *  have the attribute, and an agent that is dead, counts nowhere. */
export interface Counted {
  values: Numbers;
  n: number;
  has: ((i: number) => boolean) | null;
}

/** The smallest and largest value; undefined when nobody has a number. */
function rangeOf({ values, n, has }: Counted): { mn: number; mx: number } | undefined {
  let mn = Infinity, mx = -Infinity;
  for (let i = 0; i < n; i++) {
    if (has && !has(i)) continue;
    const v = values[i] ?? 0;
    if (v < mn) mn = v;
    if (v > mx) mx = v;
  }
  if (!Number.isFinite(mn) || !Number.isFinite(mx)) return undefined;
  // All alike: widen the range, so that the histogram has its shape.
  return { mn, mx: mn === mx ? mn + 1 : mx };
}

const binLabel = (lo: number, hi: number): string => `${lo.toFixed(2)}\u2013${hi.toFixed(2)}`;

/** The total, or how many have each value. */
export function countLinked(def: CountedAs, counted: Counted): number | Record<string, number> | undefined {
  const { values, n, has } = counted;
  if (def.aggregation === 'total') {
    let sum = 0;
    for (let i = 0; i < n; i++) {
      if (has && !has(i)) continue;
      sum += values[i] ?? 0;
    }
    return sum;
  }
  if (def.attrType === 'bool') {
    let t = 0;
    let all = 0;
    for (let i = 0; i < n; i++) {
      if (has && !has(i)) continue;
      all++;
      if (values[i]) t++;
    }
    return { 'true': t, 'false': all - t };
  }
  const freq: Record<string, number> = {};
  if (def.attrType === 'tag') {
    const opts = def.tagOptions || [];
    for (const name of opts) freq[name] = 0;
    for (let i = 0; i < n; i++) {
      if (has && !has(i)) continue;
      const name = opts[values[i] ?? 0];
      if (name !== undefined) freq[name] = (freq[name] ?? 0) + 1;
    }
    return freq;
  }
  if (def.attrType === 'integer') {
    for (let i = 0; i < n; i++) {
      if (has && !has(i)) continue;
      const k = String(values[i] ?? 0);
      freq[k] = (freq[k] ?? 0) + 1;
    }
    return freq;
  }
  if (def.attrType !== 'float') return undefined;
  const bins = Math.max(1, def.binCount ?? 10);
  const found = rangeOf(counted);
  if (!found) return freq;
  const { mn, mx } = found;
  const range = mx - mn;
  const step = range / bins;
  const counts: number[] = new Array(bins).fill(0);
  for (let i = 0; i < n; i++) {
    if (has && !has(i)) continue;
    let b = Math.floor((((values[i] ?? 0) - mn) / range) * bins);
    if (b >= bins) b = bins - 1;
    if (b < 0) b = 0;
    counts[b]! += 1;
  }
  for (let b = 0; b < bins; b++) freq[binLabel(mn + b * step, b === bins - 1 ? mx : mn + (b + 1) * step)] = counts[b]!;
  return freq;
}

export interface PlacedAs extends CountedAs {
  spatialBinMode?: string;
  spatialBinCount?: number;
  spatialBinSize?: number;
}

/** The same per place along one axis of the grid (chromatogram): each value that `countLinked`
 *  tells apart is a curve, an array with one number per bin of the axis. A Decimal frequency
 *  has bins of values too, one curve each. `placeOf`: the row, column or layer of an entity. */
export function countAlong(def: PlacedAs, counted: Counted, placeOf: (i: number) => number, axisLen: number): Record<string, number[]> | undefined {
  const { values, n, has } = counted;
  const absolute = def.spatialBinMode === 'absolute';
  const binSize = absolute ? Math.max(1, Math.floor(def.spatialBinSize ?? 1)) : 1;
  const B = absolute
    ? Math.max(1, Math.ceil(axisLen / binSize))
    : Math.max(2, Math.min(axisLen, Math.floor(def.spatialBinCount ?? 50)));
  const posBin = (i: number): number => {
    const pos = placeOf(i);
    const b = absolute ? Math.floor(pos / binSize) : Math.floor((pos / axisLen) * B);
    return b >= B ? B - 1 : b < 0 ? 0 : b;
  };
  const newSeries = (): number[] => new Array(B).fill(0) as number[];

  if (def.aggregation === 'total') {
    const series = newSeries();
    for (let i = 0; i < n; i++) {
      if (has && !has(i)) continue;
      series[posBin(i)]! += values[i] ?? 0;
    }
    return { total: series };
  }
  if (def.attrType === 'bool') {
    const t = newSeries();
    const f = newSeries();
    for (let i = 0; i < n; i++) {
      if (has && !has(i)) continue;
      const b = posBin(i);
      if (values[i]) t[b]! += 1; else f[b]! += 1;
    }
    return { 'true': t, 'false': f };
  }
  const result: Record<string, number[]> = {};
  if (def.attrType === 'tag') {
    const opts = def.tagOptions || [];
    for (const name of opts) result[name] = newSeries();
    for (let i = 0; i < n; i++) {
      if (has && !has(i)) continue;
      const name = opts[values[i] ?? 0];
      if (name !== undefined) result[name]![posBin(i)]! += 1;
    }
    return result;
  }
  if (def.attrType === 'integer') {
    for (let i = 0; i < n; i++) {
      if (has && !has(i)) continue;
      const k = String(values[i] ?? 0);
      (result[k] ?? (result[k] = newSeries()))[posBin(i)]! += 1;
    }
    return result;
  }
  if (def.attrType !== 'float') return undefined;
  const vbins = Math.max(1, def.binCount ?? 10);
  const found = rangeOf(counted);
  if (!found) return result;
  const { mn, mx } = found;
  const range = mx - mn;
  const vstep = range / vbins;
  const labels = Array.from({ length: vbins }, (_, vb) => binLabel(mn + vb * vstep, vb === vbins - 1 ? mx : mn + (vb + 1) * vstep));
  for (const label of labels) result[label] = newSeries();
  for (let i = 0; i < n; i++) {
    if (has && !has(i)) continue;
    let vb = Math.floor((((values[i] ?? 0) - mn) / range) * vbins);
    if (vb >= vbins) vb = vbins - 1;
    else if (vb < 0) vb = 0;
    result[labels[vb]!]![posBin(i)]! += 1;
  }
  return result;
}
