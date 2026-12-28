import type { AttrOwner } from '../../modeler/vpl/compiler/subAttribute';
import type { WebGPURuntime } from './webgpuRuntime';

/**
 * HOW MANY ARE IN EACH STATE of a state machine, for the diagram on screen. Counted only
 * while the diagram is shown with its Counts box ticked, and never more often than costs
 * a few percent of the run (see `scheduleStateCounts` in sim.worker.ts).
 */
export interface StateCounts {
  /** Per option of the tag. */
  counts: number[];
  /** Those that are in no state: they do not have the tag, or it holds another value. */
  none: number;
}

type Values = ArrayLike<number>;

/** On the CPU. `alive`: absent for cells, which are always there. */
export function countStates(values: Values, options: number, owners: ReadonlyArray<{ values: Values; allowed: readonly number[] }>, n: number, alive?: Values): StateCounts {
  const counts = new Array<number>(options).fill(0);
  let none = 0;
  if (owners.length === 0 && !alive) {
    // The whole board, up to 25 million cells: a typed array, and no other test.
    const all = new Uint32Array(options + 1);
    for (let i = 0; i < n; i++) { const v = values[i]!; all[v >= 0 && v < options ? v : options]!++; }
    return { counts: [...all.subarray(0, options)], none: all[options]! };
  }
  const allowed = owners.map(o => new Set(o.allowed));
  for (let i = 0; i < n; i++) {
    if (alive && !alive[i]) continue;
    const v = values[i]!;
    let there = v >= 0 && v < options;
    for (let k = 0; there && k < owners.length; k++) there = allowed[k]!.has(owners[k]!.values[i]!);
    if (there) counts[v]!++; else none++;
  }
  return { counts, none };
}

const CELLS_EACH = 64, GROUP = 64;

/** The same on the graphics card, for cells whose values are there. Every invocation counts
 *  a run of cells by itself and adds its sums at the end: one shared counter for all cells
 *  would make them wait for each other. */
export function stateCountShader(offsetOf: (attrId: string) => number, attrId: string, options: number, owners: readonly AttrOwner[], total: number): string {
  const there = owners.map(o => `(${o.values.length === 0 ? 'false' : o.values.map(v => `attrs[${offsetOf(o.parent.id)}u + i] == ${v >>> 0}u`).join(' || ')})`);
  return `
@group(0) @binding(0) var<storage, read> attrs: array<u32>;
@group(0) @binding(1) var<storage, read_write> sums: array<atomic<u32>>;
@compute @workgroup_size(${GROUP})
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  var own: array<u32, ${options + 1}>;
  let first = gid.x * ${CELLS_EACH}u;
  for (var i = first; i < min(first + ${CELLS_EACH}u, ${total}u); i++) {
    let v = attrs[${offsetOf(attrId)}u + i];
    let there = ${['v < ' + options + 'u', ...there].join(' && ')};
    own[select(${options}u, v, there)] += 1u;
  }
  for (var k = 0u; k <= ${options}u; k++) { if (own[k] > 0u) { atomicAdd(&sums[k], own[k]); } }
}`;
}

/** One per runtime, for the last question asked: it changes only when another diagram is shown. */
const compiled = new WeakMap<WebGPURuntime, { code: string; pipeline: GPUComputePipeline }>();

export async function countStatesOnGpu(rt: WebGPURuntime, attrId: string, options: number, owners: readonly AttrOwner[]): Promise<StateCounts | null> {
  const at = new Map(rt.layout.attrs.map(a => [a.id, a.wordOffset]));
  if (!rt.attrsReadBuf || [attrId, ...owners.map(o => o.parent.id)].some(id => !at.has(id))) return null;
  const { device } = rt, { total } = rt.layout;
  const code = stateCountShader(id => at.get(id)!, attrId, options, owners, total);
  let made = compiled.get(rt);
  if (made?.code !== code) {
    const pipeline = await device.createComputePipelineAsync({ label: 'state-counts', layout: 'auto', compute: { module: device.createShaderModule({ label: 'state-counts', code }), entryPoint: 'main' } });
    compiled.set(rt, made = { code, pipeline });
  }
  const size = (options + 1) * 4;
  const sums = device.createBuffer({ label: 'state-counts', size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
  const back = device.createBuffer({ label: 'state-counts-back', size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  try {
    const enc = device.createCommandEncoder({ label: 'state-counts' });
    const pass = enc.beginComputePass();
    pass.setPipeline(made!.pipeline);
    pass.setBindGroup(0, device.createBindGroup({
      layout: made!.pipeline.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: rt.attrsReadBuf } }, { binding: 1, resource: { buffer: sums } }],
    }));
    pass.dispatchWorkgroups(Math.ceil(total / (CELLS_EACH * GROUP))); // 5000 x 5000 cells: 6104
    pass.end();
    enc.copyBufferToBuffer(sums, 0, back, 0, size);
    device.queue.submit([enc.finish()]);
    await back.mapAsync(GPUMapMode.READ);
    const all = [...new Uint32Array(back.getMappedRange())];
    return { counts: all.slice(0, options), none: all[options]! };
  } finally {
    sums.destroy();
    back.destroy();
  }
}
