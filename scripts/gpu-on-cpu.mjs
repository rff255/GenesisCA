// A GRAPHICS DEVICE FOR NODE, just enough for the simulation worker to run its compute passes.
//
// With it a harness runs the WHOLE generation of the WebGPU engine -- upload, behaviour, force
// pass, reading back, bonds and divisions -- and not only a shader by itself: a value that the
// shader writes and nobody reads back is a fault no comparison of shaders can see. Buffers are
// plain memory, a shader runs through wgsl-on-cpu.mjs. It says nothing about what a driver
// accepts. It draws nothing, but it notes what a picture was made of (`frames`).
import { shaderOnCpu } from './wgsl-on-cpu.mjs';

const VIEWS = { f32: Float32Array, i32: Int32Array, u32: Uint32Array };
const BINDING = /@group\(0\)\s*@binding\((\d+)\)\s*var<[^>]*>\s*(\w+)\s*:\s*([^;]+);/g;

/** What the shader sees at a binding: a list, one number that several agents change, a list of four numbers each, or the fields of a struct. */
function seenAs(type, memory, shader) {
  if (/^array<vec4<f32>/.test(type)) return Array.from({ length: memory.byteLength / 16 }, (_, i) => { const [x, y, z, w] = new Float32Array(memory, i * 16, 4); return { x, y, z, w }; });
  const [, list, of, one] = /^(?:(array)<(?:atomic<)?(\w+)>*|atomic<(\w+)>)$/.exec(type) ?? [];
  if (list || one) return new VIEWS[of ?? one](memory);
  const fields = new RegExp(`struct ${type} \\{([^}]*)\\}`).exec(shader)[1].replace(/\/\/[^\n]*/g, '').matchAll(/(\w+)\s*:\s*(?:atomic<)?(\w+)/g);
  return Object.defineProperties({}, Object.fromEntries([...fields].map(([, name, kind], k) => {
    const view = new VIEWS[kind](memory);
    return [name, { get: () => view[k], set: v => { view[k] = v; } }];
  })));
}

class Buffer {
  constructor(size) { this.memory = new ArrayBuffer(size); }
  get size() { return this.memory.byteLength; }
  mapAsync() { return Promise.resolve(); }
  getMappedRange(from = 0, size = this.memory.byteLength - from) { return this.memory.slice(from, from + size); }
  unmap() {}
  destroy() {}
}

/** Puts `navigator.gpu` and its constants in place. The device counts its passes in `passes`, by entry point and by label, and
 *  keeps the last buffer of every name in `named`. For every picture on a canvas (`canvasOf`) `frames`
 *  gets the agents and colors it was made of. `rough`: numbers as rough as on a card. */
export function installGpu({ rough = false } = {}) {
  const frames = [], texture = { width: 8, height: 8, createView: () => texture, destroy() {} };
  const passes = {}, named = {}, lost = new Promise(() => {});
  const bytes = (data, from = 0, count) => {
    const unit = ArrayBuffer.isView(data) ? data.BYTES_PER_ELEMENT : 1, start = (data.byteOffset ?? 0) + from * unit;
    return new Uint8Array(data.buffer ?? data, start, count === undefined ? data.byteLength - from * unit : count * unit);
  };
  const copy = (from, at, to, there, size) => {
    if (at + size > from.memory.byteLength || there + size > to.memory.byteLength) throw new Error('a copy goes past the end of a buffer');
    new Uint8Array(to.memory).set(new Uint8Array(from.memory, at, size), there);
  };
  const dispatch = ({ code, entry }, { layout, entries }, x, y) => {
    passes[entry] = (passes[entry] ?? 0) + 1;
    const wanted = [...code.matchAll(BINDING)], bound = new Map(entries.map(e => [e.binding, e.resource.buffer]));
    // As a card does: what is bound is what the layout says, and the shader finds all it names there.
    if (layout.entries.map(e => e.binding).join() !== entries.map(e => e.binding).join()) throw new Error(`${entry}: the bind group is not as its layout`);
    const buffers = Object.fromEntries(wanted.map(([, at, name, type]) => {
      if (!bound.has(+at)) throw new Error(`${entry}: nothing is bound at ${at}`);
      return [name, seenAs(type.trim(), bound.get(+at).memory, code)];
    }));
    const size = +/@workgroup_size\((\d+)/.exec(code)[1], run = shaderOnCpu(code, entry, buffers, { x, y, z: 1 }, rough);
    if (!code.includes('workgroupBarrier')) { for (let row = 0; row < y; row++) for (let i = 0; i < x * size; i++) run(i, row); return; }
    if (x * y !== 1) throw new Error(`${entry}: one workgroup at a time can wait for itself here`);
    for (let waiting = Array.from({ length: size }, (_, i) => run(i)); waiting.length;) waiting = waiting.filter(one => !one.next().done);
  };
  const device = {
    limits: {}, features: new Set(), lost, addEventListener() {}, destroy() {}, passes, named, frames,
    canvasOf: () => ({ width: 8, height: 8, getContext: () => ({ configure() {}, unconfigure() {}, getCurrentTexture: () => texture }) }),
    createTexture: () => texture, createSampler: () => ({}), createRenderPipeline: x => x, createRenderPipelineAsync: async x => x,
    pushErrorScope() {}, popErrorScope: async () => null,
    createBuffer: ({ size, label }) => (named[label] = new Buffer(size)),
    createShaderModule: ({ code }) => ({ code, getCompilationInfo: async () => ({ messages: [] }) }),
    createBindGroupLayout: x => x, createPipelineLayout: x => x, createBindGroup: x => x,
    createComputePipeline: ({ compute }) => ({ code: compute.module.code, entry: compute.entryPoint }),
    createComputePipelineAsync: async x => device.createComputePipeline(x),
    queue: {
      writeBuffer(to, at, data, from, count) { new Uint8Array(to.memory).set(bytes(data, from, count), at); },
      onSubmittedWorkDone: async () => {},
      submit(lists) { for (const list of lists) for (const command of list) command(); },
    },
    createCommandEncoder() {
      const commands = [];
      return {
        finish: () => commands,
        clearBuffer: b => commands.push(() => new Uint8Array(b.memory).fill(0)),
        copyBufferToBuffer: (...a) => commands.push(() => copy(...a)),
        beginRenderPass: ({ label }) => ({ setPipeline() {}, setBindGroup() {}, setVertexBuffer() {}, draw() {}, end() { commands.push(() => frames.push({ label, agents: new Float32Array(named.agentF32.memory.slice(0)), colors: new Uint8Array(named.agentColors.memory.slice(0)) })); } }),
        beginComputePass({ label } = {}) {
          let pipeline, group;
          return { setPipeline: p => { pipeline = p; }, setBindGroup: (_, g) => { group = g; }, end() {},
            dispatchWorkgroups(x, y = 1) { const [p, g] = [pipeline, group]; commands.push(() => { passes[label] = (passes[label] ?? 0) + 1; dispatch(p, g, x, y); }); } };
        },
      };
    },
  };
  Object.assign(globalThis, {
    GPUBufferUsage: { MAP_READ: 1, MAP_WRITE: 2, COPY_SRC: 4, COPY_DST: 8, INDEX: 16, VERTEX: 32, UNIFORM: 64, STORAGE: 128, INDIRECT: 256, QUERY_RESOLVE: 512 },
    GPUMapMode: { READ: 1, WRITE: 2 }, GPUShaderStage: { VERTEX: 1, FRAGMENT: 2, COMPUTE: 4 }, GPUTextureUsage: { COPY_SRC: 1, COPY_DST: 2, TEXTURE_BINDING: 4, STORAGE_BINDING: 8, RENDER_ATTACHMENT: 16 },
  });
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { gpu: { requestAdapter: async () => ({ limits: {}, requestDevice: async () => device }) } } });
  return device;
}
