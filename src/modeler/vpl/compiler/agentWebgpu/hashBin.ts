import { HASH_PAD_F32 } from '../agentHashWalk';

/** WGSL: the bin an agent stands in on one axis, from `q = (position - origin) / binSize`. The
 *  mirror of `hashBinOf` (src/simulator/engine/hashBin.ts): on a torus an agent outside the world
 *  stands in the bin of the place it is seen at. Used by the force pass and by the index that is
 *  made on the card. Whole numbers are wrapped as i32, because an f32 division on the card may
 *  miss a whole result by a little. */
export const HASH_BIN_WGSL = `
fn hashBinOf(q: f32, n: u32, torus: u32) -> i32 {
  let m: i32 = i32(n);
  let b: i32 = i32(floor(clamp(q, -1.0e9, 1.0e9)));
  if (torus != 0u) { return ((b % m) + m) % m; }
  return clamp(b, 0, m - 1);
}`;

/** WGSL lines that set `first` and `last`, the bins of one axis in reach of an agent at `p`. The
 *  rule is explained in ../agentHashWalk.ts. `last` may pass the end of the world on a torus by
 *  less than one world: the loop takes `n` off. */
export function hashRangeWgsl(v: {
  first: string; last: string; reach: string; p: string; origin: string; size: string; n: string; torus: string; indent: string;
}): string[] {
  const { first, last, reach, p, origin, size, n, torus, indent } = v;
  const pad = `${first}_pad`, lo = `${first}_lo`, hi = `${first}_hi`, m = `${first}_n`;
  return [
    `let ${m}: i32 = i32(${n});`,
    `let ${pad}: f32 = ${reach} + (${reach} + abs(${p}) + f32(${m}) * ${size}) * ${HASH_PAD_F32};`,
    `let ${lo}: f32 = floor((${p} - ${pad} - ${origin}) / ${size}); let ${hi}: f32 = floor((${p} + ${pad} - ${origin}) / ${size});`,
    `var ${first}: i32; var ${last}: i32;`,
    `if (${torus} != 0u) {`,
    `  var ${first}_c: i32 = ${m} - 1;`,
    `  if (${hi} - ${lo} < f32(${m})) { ${first} = i32(${lo}); ${first}_c = i32(${hi} - ${lo}); }`,
    `  else { ${first} = i32(floor((${p} - ${origin}) / ${size})) - ((${m} - 1) >> 1u); }`,
    `  ${first} = ((${first} % ${m}) + ${m}) % ${m}; ${last} = ${first} + ${first}_c;`,
    `} else {`,
    `  ${first} = i32(clamp(${lo}, 0.0, f32(${m} - 1))); ${last} = i32(clamp(${hi}, 0.0, f32(${m} - 1)));`,
    `}`,
  ].map(l => indent + l);
}
