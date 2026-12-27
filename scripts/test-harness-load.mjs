// The harnesses load a model file through `migrateForHarness`, the app through the reducer's
// LOAD_MODEL. A file from an older version must come out the same, or the harnesses test and
// hash a rule that nobody runs.
//
//   node scripts/test-harness-load.mjs
//
// Every shipped model, loaded both ways, must compile to the same output on every surface. A
// small old file with one of each retired node and table must become the same graph. Controls:
// without any one of the migrations of nodes and tables, something must differ.
import { build } from 'esbuild';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MODELS = join(ROOT, 'public/models');
const dir = mkdtempSync(join(tmpdir(), 'gca-load-'));
process.on('exit', () => rmSync(dir, { recursive: true, force: true }));

let builds = 0;
/** The two loaders; `without` is a line of migrateForHarness to leave out. */
async function load(without) {
  const outfile = join(dir, `${builds++}.mjs`);
  const leaveOut = { name: 'leave-out', setup(b) {
    b.onLoad({ filter: /compileHarness\.ts$/ }, ({ path }) => {
      const source = readFileSync(path, 'utf8'), line = source.split(/\r?\n/).find(l => l.startsWith('  m = ') && l.includes(`${without}(`));
      if (!line) throw new Error(`no line with ${without}`);
      return { contents: source.replace(line, ''), loader: 'ts' };
    });
  } };
  await build({
    stdin: { contents: `export { compileAll, migrateForHarness } from './src/dev/compileHarness.ts'; export { modelReducer } from './src/model/ModelContext.tsx';`, resolveDir: ROOT, loader: 'ts' },
    bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'error', external: ['@tauri-apps/*'], plugins: without ? [leaveOut] : [],
  });
  return import(pathToFileURL(outfile).href);
}

/** An old file with one of each: four retired nodes, one with a former shape, an old table. */
function oldFile() {
  const node = (id, nodeType, config) => ({ id, type: 'caNode', position: { x: 0, y: 0 }, data: { nodeType, config } });
  const wire = (cat, a, out, b, into) => ({ id: `${a}${b}${into}`, source: a, target: b, sourceHandle: `output_${cat}_${out}`, targetHandle: `input_${cat}_${into}` });
  return {
    schemaVersion: 1, properties: { name: 'old', gridWidth: 8, gridHeight: 8, boundaryTreatment: 'torus' },
    attributes: [{ id: 'kind', name: 'kind', type: 'tag', tagOptions: ['a', 'b', 'c'], defaultValue: '0', description: '', isModelAttribute: false },
      { id: 'table', name: 'table', type: 'interactionTable', defaultValue: '0', description: '', isModelAttribute: true, tableValues: { 'x|none': 2 } }],
    neighborhoods: [{ id: 'near', name: 'near', coords: [[0, 1], [1, 0]] }], mappings: [{ id: 'look', name: 'look', description: '', isAttributeToColor: true }],
    variegatedCells: { enabled: true, sourceAttributeId: 'kind', faceLabels: ['x', 'y'], facePatterns: [{ id: 'p', name: 'p', faces: { N: 'x' } }] },
    graphNodes: [node('step', 'step', {}), node('move', 'moveSelfToNeighbor', { neighborhoodId: 'near', transferOrientation: true, _port_payload_0: '1' }), node('two', 'tagConstant', { attributeId: 'kind', tagIndex: 2 }), node('set', 'setAttribute', { attributeId: 'kind' }),
      node('map', 'outputMapping', { mappingId: 'look' }), node('scale', 'colorInterpolation', { method: 'linear', _port_r1: '10', _port_g2: '99' }), node('paint', 'setColorViewer', { mappingId: 'look' }), node('sign', 'setCellGlyph', { mappingId: 'look', _port_code: '65' })],
    graphEdges: [wire('flow', 'step', 'do', 'set', 'do'), wire('flow', 'set', 'next', 'move', 'do'), wire('value', 'two', 'value', 'set', 'value'), wire('value', 'two', 'value', 'move', 'payload_0'),
      wire('flow', 'map', 'do', 'paint', 'do'), wire('flow', 'paint', 'next', 'sign', 'do'), ...['r', 'g', 'b'].flatMap(c => [wire('value', 'scale', c, 'paint', c), wire('value', 'scale', c, 'sign', c)])],
  };
}

/** Where the two loaders differ. */
function differences({ compileAll, migrateForHarness, modelReducer }, files) {
  const inTheApp = file => modelReducer({ modelVersion: 0 }, { type: 'LOAD_MODEL', model: file }).model, out = [];
  const parts = m => [m.graphNodes, m.graphEdges, m.macroDefs, m.attributes, m.variegatedCells].map(p => JSON.stringify(p));
  const [here, there] = [migrateForHarness(oldFile()), inTheApp(oldFile())].map(parts);
  here.forEach((part, k) => { if (part !== there[k]) out.push(`the old file: ${['nodes', 'wires', 'macros', 'attributes', 'faces'][k]}`); });
  for (const f of files) {
    const read = () => JSON.parse(readFileSync(join(MODELS, f), 'utf8'));
    const [a, b] = [migrateForHarness(read()), inTheApp(read())].map(m => compileAll(m));
    for (const layer of Object.keys(a)) for (const surface of Object.keys(a[layer])) if (JSON.stringify(a[layer][surface]) !== JSON.stringify(b[layer][surface])) out.push(`${f}: ${layer}.${surface}`);
  }
  return out;
}

const files = readdirSync(MODELS).filter(f => f.endsWith('.gcaproj'));
const found = differences(await load(), files);
let failed = found.length;
for (const f of found) console.log(`✗ ${f}`);
for (const what of ['migrateColorInterpolationNodes', 'migrateTagConstantNodes', 'migrateMoveSelfToNeighborNodes', 'migrateSetCellLooksNodes', 'migrateLookupTables']) {
  const [first] = differences(await load(what), []);
  console.log(first ? `✓ control: without ${what} → ${first}` : `✗ control: without ${what} — NOT CAUGHT`);
  if (!first) failed++;
}
console.log(failed ? `${failed} failed` : `${files.length} shipped models and one old file: loaded as in the app`);
process.exit(failed ? 1 : 0);
