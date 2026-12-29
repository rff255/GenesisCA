/** The bin an agent stands in on one axis, from `q = (position - origin) / binSize` and the number
 *  of bins `n`. The ONE definition in JavaScript: the index and everything that asks "which bin am I
 *  in?" (forces, collision, auto-bond) must agree, or an agent looks around the wrong bin and pushes
 *  others that do not push back. Its mirrors: `emitBinOf` in agentWasm/compile.ts, and `HASH_BIN_WGSL`
 *  in agentWebgpu/hashBin.ts.
 *
 *  On a torus an agent outside the world (Static motion, a brush, a file) stands in the bin of the
 *  place it is seen at, around the edge. In a bounded world it counts to the outermost bin. */
export function hashBinOf(q: number, n: number, torus: boolean): number {
  if (q >= 0 && q < n) return q | 0;
  if (!torus) return q >= n ? n - 1 : 0;
  const whole = Math.floor(q);
  const w = whole - Math.floor(whole / n) * n;
  return w >= 0 && w < n ? w : 0;
}
