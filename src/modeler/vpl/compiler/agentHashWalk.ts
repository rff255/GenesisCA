// How an agent search walks the bins of the spatial hash. ONE rule, written once for JavaScript
// (here), once for WebAssembly (`emitHashStencil`, agentWasm/compile.ts) and once for WebGPU
// (`emitHashStencil`, agentWebgpu/compile.ts). Change one, change all three.
//
// THE RULE, for each axis with n bins of size s from origin o, for an agent at p:
//
//   reach  = |radius| + the largest move of an agent since the bins were made
//   pad    = reach + a margin for rounding
//   first  = floor((p - pad - o) / s)       last = floor((p + pad - o) / s)
//   torus:   more than n bins, or not a number → every bin once, beginning (n-1)/2 bins before
//            the agent's own; then first is wrapped into [0, n)
//   bounded: both are limited to [0, n-1]
//
// Every agent in reach lies between p - reach and p + reach, and the same division sorted it into
// a bin between `first` and `last`. So the walk is right for EVERY radius; how large the bins are
// only decides how fast it is. On a torus the range never holds more than n bins, so no agent
// comes twice. The distance test behind it is unchanged: the walk only offers candidates.
//
// THE ORDER of the bins (z, y, x) and "every bin once, centered" give a list in the same order as
// the 3x3(x3) walk that was here before, wherever that one was right.
//
// The loops count from `first` in whole numbers below 2n, so they end for any input.

import type { GraphNode } from '../../../model/types';

/** The margin, as a part of (reach + |p| + the width of all bins). The bins are sorted with one
 *  rounding and searched with another; an agent on the border of a bin may land on either side. */
export const HASH_PAD_F64 = 2 ** -40;
/** On the card the CPU sorts in f64 and the shader asks in f32. */
export const HASH_PAD_F32 = 2 ** -18;

/** The nodes that look for agents by distance. Every other search is lowered into one of them. */
export const AGENT_SEARCH_TYPES: ReadonlySet<string> = new Set(['getNearbyAgents', 'getAgentsInView', 'senseHemifield']);

/** A behavior that moves agents AND searches: the bins were made before the first move, so the
 *  behavior keeps the largest move so far (`_moved`) and every search looks further by it.
 *  Every other model compiles without a trace of this. */
export const tracksMoves = (nodes: readonly GraphNode[]): boolean =>
  nodes.some(n => n.data.nodeType === 'setAgentPosition') && nodes.some(n => AGENT_SEARCH_TYPES.has(n.data.nodeType));

/** The top of a behavior that tracks its moves: where every agent was when the bins were made. */
export const moveTrackingDecl = (is3d: boolean): string[] => [
  '  let _moved = 0;',
  `  const _fromX = _agentX.slice(0, highWater), _fromY = _agentY.slice(0, highWater)${is3d ? ', _fromZ = _agentZ.slice(0, highWater)' : ''};`,
  // Around a torus the move is the short way. Not a number or infinite: every bin from now on.
  '  const _noteMove = (now, from, size) => { let d = Math.abs(now - from); if (_fieldBoundaryTorus) d = Math.abs(d - Math.floor(d / size + 0.5) * size); if (!(d <= _moved)) _moved = d >= 0 ? d : Infinity; };',
];

/** After agent `id` got a new place. An agent that is not in the bins (new, dead) does not count. */
export const noteMoveJs = (id: string, is3d: boolean): string =>
  ` if (${id} < highWater && _alive[${id}]) { _noteMove(_agentX[${id}], _fromX[${id}], _fieldW); _noteMove(_agentY[${id}], _fromY[${id}], _fieldH);${is3d ? ` _noteMove(_agentZ[${id}], _fromZ[${id}], _fieldD);` : ''} }`;

/** The candidates of a search in JavaScript: the bins in reach, or every agent when there are no
 *  bins. Reads `__xi`/`__yi`[/`__zi`], `__r2` and `__tor`; `test(expr)` is the text for one id. */
export function hashWalkJs(is3d: boolean, moves: boolean, test: (idExpr: string) => string): string {
  const axis = (a: string, A: string): string => {
    const n = `_hashNBins${A}`, s = `_hashBinSize${A}`, o = `_hashOrigin${A}`, p = `__${a}i`;
    return `const __p${a}=__reach+(__reach+Math.abs(${p})+${n}*${s})*${HASH_PAD_F64};`
      + `let __${a}0=Math.floor((${p}-__p${a}-${o})/${s}),__${a}1=Math.floor((${p}+__p${a}-${o})/${s});`
      + `if(__tor){let __c=__${a}1-__${a}0;if(!(__c<${n})){__${a}0=Math.floor((${p}-${o})/${s})-((${n}-1)>>1);__c=${n}-1;}`
      + `__${a}0-=Math.floor(__${a}0/${n})*${n};if(!(__${a}0>=0&&__${a}0<${n}))__${a}0=0;__${a}1=__${a}0+__c;}`
      + `else{if(!(__${a}0>0))__${a}0=0;else if(!(__${a}0<${n}))__${a}0=${n}-1;if(!(__${a}1<${n}))__${a}1=${n}-1;else if(!(__${a}1>0))__${a}1=0;}`
      + `__${a}0|=0;__${a}1|=0;`;
  };
  const loop = (a: string, A: string): string =>
    `for(let __e${a}=__${a}0;__e${a}<=__${a}1;__e${a}++){const __nb${a}=__e${a}<_hashNBins${A}?__e${a}:__e${a}-_hashNBins${A};`;
  return `if(_hashValid){let __reach=Math.sqrt(__r2);if(!(__reach>=0))__reach=0;${moves ? '__reach+=_moved;' : ''}`
    + axis('x', 'X') + axis('y', 'Y') + (is3d ? axis('z', 'Z') : '')
    + (is3d ? loop('z', 'Z') : '') + loop('y', 'Y') + loop('x', 'X')
    + `const __b=${is3d ? '(__nbz*_hashNBinsY+__nby)' : '__nby'}*_hashNBinsX+__nbx;`
    + `for(let __p=_hashBinStart[__b];__p<_hashBinStart[__b+1];__p++)${test('_hashBinAgents[__p]')}`
    + (is3d ? '}}}' : '}}')
    + `}else{for(let __all=0;__all<highWater;__all++)${test('__all')}}`;
}
