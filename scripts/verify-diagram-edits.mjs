// STATE DIAGRAM EDITS — every edit the editor can make, through the real reducer and the
// real undo history.
//
//   A — each edit, one by one, against what it is documented to do.
//   B — random edits, fixed seed, hundreds in a row on cells and on agents. After each one
//       the model must hold together (`faults`); then undo all the way back and redo all
//       the way forward, every model on the way equal to the one that was there.
//   C — the deletion dialog: what it lists is what is really gone.
//   D — the problems shown beside a diagram.
//   E — what is written beside inputs and arrows, the list of states, and where the arrows
//       and their labels are drawn.
//   F — duplicate an attribute. G — delete or retype what a formula names.
//   H — a macro that comes or goes with a change on the canvas.
//   I — a diagram of the whole model: which rules run it, what may stand in it.
//   Z — NEGATIVE CONTROLS, always run: the same suite over a source mutated in memory must
//       FAIL, in the section named.
//
// Whether a machine made with these edits RUNS right is section J of
// verify-state-machines.mjs, which builds all its machines with them.
//
// Run from the repo root:  node scripts/verify-diagram-edits.mjs
import { build } from 'esbuild';
import { mkdtempSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join, dirname, resolve } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { eq, faults, find, listOf } from './diagram-faults.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'gca-edits-'));
const ENTRY = `
export { modelReducer, keepHistory } from './src/model/ModelContext.tsx';
export { travel, clearHistory, setCurrentPlace, pushSnapshot } from './src/modeler/vpl/graphHistory.ts';
export * from './src/model/diagramEdits.ts';
export { deletionOf, deletionOfDiagram, isHarmless } from './src/model/deletion.ts';
export { machineProblems, runsOf } from './src/modeler/vpl/compiler/machineProblems.ts';
export { formulaAsGraph } from './src/modeler/vpl/compiler/stateMachines.ts';
export { removeDiagram, outline } from './src/model/stateMachine.ts';
export { ownedBy, removeWithOwned } from './src/model/attributeCascade.ts';
export { automaticName, changeInput, firstCondition, inputText, renameInput, shortened, unusedInputs, wordFor, wordProblem } from './src/model/diagramText.ts';
export { whyNotHere } from './src/modeler/vpl/ownedGraph.ts';
export { setOpenMacroScope } from './src/modeler/vpl/graphState.ts';
export { diagramAttrListFor } from './src/modeler/vpl/explicitControls.ts';
export { freeSpot } from './src/model/diagramGeometry.ts';
export { stateColors, viewsOf } from './src/model/stateColors.ts';
export { arrowShapes } from './src/modeler/stateMachine/arrowShapes.ts';
`;

let seq = 0;
async function load(edits = []) {
  const outfile = join(dir, `bundle${seq++}.mjs`);
  const applied = new Set();
  await build({
    stdin: { contents: ENTRY, resolveDir: ROOT, loader: 'ts' },
    bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'error', absWorkingDir: ROOT,
    define: { 'import.meta.env.DEV': 'false' },
    plugins: edits.length === 0 ? [] : [{
      name: 'mutate',
      setup(b) {
        b.onLoad({ filter: /\.tsx?$/ }, ({ path }) => {
          const mine = edits.filter(e => path.replace(/\\/g, '/').endsWith(e.file));
          if (mine.length === 0) return undefined;
          let src = readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
          for (const e of mine) {
            if (!src.includes(e.from)) throw new Error(`mutation anchor is gone: ${e.from}`);
            src = src.split(e.from).join(e.to);
            applied.add(e);
          }
          return { contents: src, loader: path.endsWith('x') ? 'tsx' : 'ts' };
        });
      },
    }],
  });
  if (applied.size !== edits.length) throw new Error('a mutated file was not part of the bundle');
  return import(pathToFileURL(outfile).href);
}

// ---------------------------------------------------------------------------
// A small model, and what must hold in it after any edit
// ---------------------------------------------------------------------------
const node = (id, nodeType, config = {}) => ({ id, type: 'caNode', position: { x: 0, y: 0 }, data: { nodeType, config } });
const attribute = (id, type, extra = {}) => ({ id, name: id, type, description: '', isModelAttribute: false, defaultValue: '0', ...extra });

function startModel(agents) {
  const list = [
    attribute('type', 'tag', { tagOptions: ['Stem', 'Nerve', 'Blood', 'Skin'], defaultValue: '0' }),
    attribute('mood', 'tag', { tagOptions: ['calm', 'angry'] }),
    attribute('age', 'integer'), attribute('sick', 'bool', { defaultValue: 'false' }), attribute('iron', 'float'),
  ];
  const nodes = [node('root', agents ? 'behaviourStep' : 'step'), node('const', 'getConstant', { constType: 'tag', tagAttributeId: 'type', constValue: '2' }), node('is', 'isInState', { attributeId: 'type', stateId: '' })];
  return {
    schemaVersion: 2,
    properties: { name: '', gridWidth: 4, gridHeight: 4, topology: '2d-grid', boundaryTreatment: 'torus', updateMode: 'synchronous', tags: [] },
    topologyMode: { gridCells: !agents, agents },
    attributes: agents ? [] : list, agentAttributes: agents ? list : [], bondAttributes: [],
    neighborhoods: [{ id: 'hood', name: 'hood', description: '', coords: [[0, 1], [1, 0]], margin: 1, tags: {} }],
    mappings: [], agentMappings: [], indicators: [], variables: [], agentVariables: [],
    graphNodes: agents ? [] : nodes, graphEdges: [], agentGraphNodes: agents ? nodes : [], agentGraphEdges: [],
    overseerGraphNodes: [], overseerGraphEdges: [], macroDefs: [], presets: [],
  };
}
// ===========================================================================
/** The reducer and the history, as the app's store uses them. */
function store(M, model) {
  M.clearHistory();
  M.setCurrentPlace({ graph: model.topologyMode.agents ? 'agents' : 'cells', scope: ['root'] });
  let state = { model, isDirty: false, modelVersion: 1, loadedFileName: null };
  const dispatch = action => {
    const next = M.modelReducer(state, action);
    if (next !== state) M.keepHistory(action, state.model, next.model);
    state = next;
    return state.model;
  };
  return {
    get model() { return state.model; },
    dispatch,
    edit: (fn, more) => dispatch({ type: 'EDIT_MODEL', edit: fn, ...more }),
    travel: way => {
      const to = M.travel(way, state.model);
      if (to) state = M.modelReducer(state, { type: 'RESTORE_MODEL', model: to.model });
      return to;
    },
  };
}

function suite(M, sections, log) {
  const failed = [];
  let passed = 0;
  const check = (label, ok, detail = '') => {
    if (ok) { passed++; return; }
    failed.push(label);
    log(`FAIL  ${label}${detail ? ` — ${String(detail).slice(0, 400)}` : ''}`);
  };
  /** A cell or agent model whose tag has a diagram: ids s0 … s3, group g1 around Nerve and
   *  Blood, arrow a1 Stem → Nerve, arrow a2 g1 → Skin, `iron` belongs to Blood. */
  const drawn = agents => {
    let m = M.addDiagram(startModel(agents), 'type');
    const states = find(m, 'type').diagram.states.map((s, i) => ({ ...s, id: `s${i}` }));
    const key = agents ? 'agentAttributes' : 'attributes';
    m = { ...m, [key]: m[key].map(a => (a.id === 'type' ? { ...a, diagram: { ...a.diagram, states } } : a)) };
    m = M.addGroup(m, 'type', { x: 200, y: 0 }, undefined, 'g1');
    m = M.moveElements(m, 'type', { s1: { x: 230, y: 40 }, s2: { x: 230, y: 100 }, s3: { x: 700, y: 40 } }, { s1: 'g1', s2: 'g1' });
    m = M.addArrow(m, 'type', 's0', 's1', 'a1', 'x1');
    m = M.addArrow(m, 'type', 'g1', 's3', 'a2', 'x2');
    m = M.setCheck(m, 'type', 'a1', { kind: 'formula', expression: 'v > 3', inputs: [{ name: 'v', kind: 'attribute', attributeId: 'age' }] });
    m = M.setCheck(m, 'type', 'a2', { kind: 'always' });
    return M.setBelongs(M.setOwner(m, 'iron', 'type'), 'iron', '2', true);
  };
  const fill = (m, attributeId, role, elementId, config = { attributeId: 'age' }) => {
    const next = M.addGraph(m, { attributeId, role, elementId }, `${role}_${elementId}`);
    return { ...next, macroDefs: next.macroDefs.map(d => (d.id !== `${role}_${elementId}` ? d : {
      ...d, nodes: [...d.nodes, node(`${d.id}_n`, 'setAttribute', config)],
      edges: [{ id: `${d.id}_e`, source: d.nodes[0].id, target: `${d.id}_n`, sourceHandle: 'output_flow_do', targetHandle: 'input_flow_do' }],
    })) };
  };
  const diagram = m => find(m, 'type').diagram;

  if (sections.includes('A')) for (const agents of [false, true]) {
    const on = agents ? 'agents' : 'cells';
    const m = drawn(agents), d = diagram(m);
    check(`A the start holds together, ${on}`, faults(m).length === 0, faults(m));
    check(`A Add diagram, ${on}: one state per option, none on another`, d.states.length === 4 && new Set(d.states.map(s => `${s.x},${s.y}`)).size === 4);
    check(`A a second Add diagram does nothing, ${on}`, M.addDiagram(m, 'type') === m && M.addDiagram(m, 'age') === m);
    {
      const added = M.addState(m, 'type', { x: 10, y: 300 }, 'g1', 'new'), a = find(added, 'type');
      check(`A a new state is a new option, ${on}`, eq(a.tagOptions, ['Stem', 'Nerve', 'Blood', 'Skin', 'State 1']) && a.diagram.states[4].id === 'new' && a.diagram.states[4].groupId === 'g1' && faults(added).length === 0, faults(added));
      const named = M.renameElement(added, 'type', 'new', ' Bone ');
      check(`A rename a state: the option, and nothing else, ${on}`, eq(find(named, 'type').tagOptions.at(-1), 'Bone') && eq(find(named, 'type').diagram, a.diagram));
      check(`A a name that is taken or empty is refused, ${on}`, M.renameElement(named, 'type', 'new', 'Stem') === named && M.renameElement(named, 'type', 'new', '  ') === named && !!M.nameProblem(find(named, 'type'), 'new', find(named, 'type').diagram.groups[0].name) && !M.nameProblem(find(named, 'type'), 'new', 'Bone'));
      check(`A rename a group, ${on}`, diagram(M.renameElement(m, 'type', 'g1', 'Special')).groups[0].name === 'Special');
    }
    {
      const far = diagram(M.moveElements(m, 'type', { g1: { x: 1000, y: 500 } })), g = d.groups[0], s = d.states[1], t = far.states[1];
      check(`A a group moves with its content, ${on}`, far.groups[0].x === 1000 && t.x - 1000 === s.x - g.x && t.y - 500 === s.y - g.y && far.states[0].x === d.states[0].x);
      const grown = diagram(M.moveElements(m, 'type', { s2: { x: 600, y: 400 } })).groups[0];
      check(`A a group grows to fit, ${on}`, grown.x + grown.w >= 750 && grown.y + grown.h >= 440);
      const out = M.moveOutOfGroup(m, 'type', 's1');
      check(`A out of a group, beside it, ${on}`, diagram(out).states[1].groupId === undefined && diagram(out).states[1].x >= g.x + g.w && faults(out).length === 0, faults(out));
      const nested = M.moveElements(M.addGroup(m, 'type', { x: 900, y: 300 }, undefined, 'g2'), 'type', {}, { g1: 'g2' });
      check(`A a group in a group, ${on}`, diagram(nested).groups[0].parentId === 'g2' && faults(nested).length === 0, faults(nested));
      check(`A a group does not go into itself, ${on}`, diagram(M.moveElements(nested, 'type', {}, { g2: 'g1' })).groups[1].parentId === undefined);
      const small = diagram(M.resizeGroup(m, 'type', 'g1', { w: 1, h: 1 })).groups[0];
      check(`A a group cannot be smaller than its content, ${on}`, small.x + small.w >= 380 && small.y + small.h >= 140);
      const start = M.startOfGroup(m, 'type', 'g1', 's2');
      check(`A the start of a group must be in it, ${on}`, diagram(start).groups[0].initialStateId === 's2' && diagram(M.startOfGroup(m, 'type', 'g1', 's0')).groups[0].initialStateId === undefined
        && diagram(M.moveOutOfGroup(start, 'type', 's2')).groups[0].initialStateId === undefined);
      check(`A start here, ${on}`, find(M.startIn(m, 'type', 's3'), 'type').defaultValue === '3');
    }
    {
      // g1 is around (230, 40) … (380, 140). `c` lies in it, `far` does not.
      const at = { x: 250, y: 50 }, g = d.groups[0], noted = M.addComment(M.addComment(m, 'type', at, 'c'), 'type', { x: 900, y: 400 }, 'far');
      const of = (x, id = 'c') => diagram(x).comments?.find(y => y.id === id);
      check(`A a comment is only added, ${on}`, eq({ ...diagram(noted), comments: undefined }, d) && of(noted).x === 250 && of(noted).text !== '' && faults(noted).length === 0, faults(noted));
      const changed = M.changeComment(noted, 'type', 'c', { text: 'Why', color: '#804020', w: 1, h: 300 });
      check(`A a comment changes, never too small to see, ${on}`, of(changed).text === 'Why' && of(changed).color === '#804020' && of(changed).w >= 100 && of(changed).h === 300 && eq(of(changed, 'far'), of(noted, 'far')));
      check(`A the same text again is no edit, ${on}`, M.changeComment(changed, 'type', 'c', { text: 'Why' }) === changed && M.changeComment(changed, 'type', 'nobody', { text: '?' }) === changed);
      const alone = M.moveElements(noted, 'type', { c: { x: -500, y: 9 } });
      check(`A a comment moves alone and makes no group grow, ${on}`, of(alone).x === -500 && eq({ ...diagram(alone), comments: undefined }, d));
      const along = M.moveElements(noted, 'type', { g1: { x: g.x + 1000, y: g.y + 100 } });
      check(`A a group takes the comments in it along, ${on}`, of(along).x === 1250 && of(along).y === 150 && eq(of(along, 'far'), of(noted, 'far')));
      const both = M.moveElements(noted, 'type', { g1: { x: g.x + 1000, y: g.y + 100 }, c: { x: 1250, y: 150 } });
      check(`A a comment dragged with its group moves once, ${on}`, eq(of(both), of(along)));
      check(`A no arrow starts or ends at a comment, ${on}`, M.addArrow(noted, 'type', 's0', 'c') === noted && M.addArrow(noted, 'type', 'c', 's0') === noted);
      check(`A a new state keeps off a comment, ${on}`, (p => p.x + 150 <= 900 || p.x >= 1120 || p.y + 40 <= 400 || p.y >= 480)(M.freeSpot(diagram(noted), { x: 950, y: 420 })));
      check(`A a deleted group leaves its comment, ${on}`, eq(of(M.deleteElements(noted, 'type', ['g1'])), of(noted)));
      check(`A deleted comments go, the last with the list, ${on}`, eq(M.deleteElements(noted, 'type', ['c', 'far']), m) && !('comments' in diagram(M.deleteElements(noted, 'type', ['c', 'far']))) && diagram(M.deleteElements(noted, 'type', ['c'])).comments.length === 1);
      check(`A nothing is asked before a comment is deleted, ${on}`, M.isHarmless(M.deletionOf(noted, 'type', ['c'])));
      const s = store(M, noted);
      s.edit(x => M.changeComment(x, 'type', 'c', { text: 'W' }), { key: 'comment c' });
      s.edit(x => M.changeComment(x, 'type', 'c', { text: 'Wh' }), { key: 'comment c' });
      s.travel('undo');
      check(`A writing a comment is one step of undo, ${on}`, eq(s.model, noted));
    }
    {
      // Colours are only for the reader. A view of the tag has one for each option already.
      const RED = '#c0504d', of = x => M.stateColors(x, find(x, 'type')), one = M.colorStates(m, 'type', ['s1', 'g1', 'nobody'], RED);
      check(`A a state has a colour, and nothing else changes, ${on}`, eq(of(one), d.states.map(s => (s.id === 's1' ? RED : undefined))) && eq(M.colorStates(one, 'type', ['s1'], undefined), m) && !('color' in diagram(M.colorStates(one, 'type', ['s1'], undefined)).states[1]));
      check(`A the same colour again is no edit, ${on}`, M.colorStates(one, 'type', ['s1'], RED) === one && M.colorStates(one, 'type', ['g1'], RED) === one && M.colorAsView(one, 'type', undefined) === one);
      check(`A a state keeps its colour when it is moved, renamed, or another one goes, ${on}`, diagram(M.deleteElements(M.renameElement(M.moveElements(one, 'type', { s1: { x: 5, y: 5 } }), 'type', 's1', 'Bone'), 'type', ['s0'])).states[0].color === RED);
      const list = agents ? 'agentMappings' : 'mappings', view = (id, more) => ({ id, name: id, isAttributeToColor: true, linked: true, linkedAttributeId: 'type', ...more });
      const viewed = { ...one, [list]: [view('drawn', { linked: false }), view('other', { linkedAttributeId: 'mood' }), view('v', { linkedColors: { tag: [{ r: 0, g: 9, b: 255 }] } })] };
      const as = M.colorAsView(viewed, 'type', 'v');
      check(`A only a view that paints this tag has its colours, ${on}`, eq(M.viewsOf(viewed, find(viewed, 'type')).map(x => x.id), ['v']) && eq(of(M.colorAsView(viewed, 'type', 'other')), of(one)));
      check(`A the diagram takes the colours of the view, also those it never says, ${on}`, of(as)[0] === '#0009ff' && of(as).length === d.states.length && of(as).every(c => /^#[0-9a-f]{6}$/.test(c)) && new Set(of(as)).size === d.states.length, of(as));
      check(`A they follow the view, ${on}`, of({ ...as, [list]: [view('v', { linkedColors: { tag: [{ r: 255, g: 255, b: 255 }] } })] })[0] === '#ffffff');
      check(`A without the view, or not asking it, the states have their own again, ${on}`, eq(of({ ...as, [list]: [] }), of(one)) && eq(M.colorAsView(as, 'type', undefined), viewed));
    }
    {
      const a = diagram(M.addArrow(m, 'type', 's3', 's3', 'self')).arrows[2];
      check(`A a new arrow asks nothing yet, ${on}`, eq(a.check, { kind: 'formula', expression: '', inputs: [] }) && a.exits[0].to === 's3');
      check(`A an arrow needs two ends, ${on}`, M.addArrow(m, 'type', 's0', 'nowhere') === m);
      const re = diagram(M.moveArrowEnd(M.moveArrowEnd(m, 'type', 'a1', 's3'), 'type', 'x1', 'g1')).arrows[0];
      check(`A both ends of an arrow move, ${on}`, re.from === 's3' && re.exits[0].to === 'g1' && eq(re.check, d.arrows[0].check));
      check(`A an end moved to nothing stays, ${on}`, M.moveArrowEnd(m, 'type', 'x1', 'nowhere') === m && M.moveArrowEnd(m, 'type', 'x1', 's1') === m);
      let more = m;
      for (const id of ['b', 'c']) more = M.addArrow(more, 'type', 's0', 's3', id);
      const order = x => diagram(x).arrows.filter(y => y.from === 's0').map(y => y.id).join('');
      check(`A the order of the arrows, ${on}`, order(more) === 'a1bc' && order(M.reorderArrow(more, 'type', 'c', 'a1')) === 'ca1b' && order(M.reorderArrow(more, 'type', 'a1', undefined)) === 'bca1');
    }
    {
      check(`A several exits need a graph, ${on}`, M.addExit(m, 'type', 'a1', 's3') === m);
      const body = M.formulaAsGraph(m, 'type', 'a1', 'fx');
      const graph = M.openAsGraph(m, 'type', 'a1', body, 'check');
      const def = graph.macroDefs[0], end = def.nodes.find(n => n.data.nodeType === 'macroOutput');
      check(`A open as a graph: the answer reaches the exit, ${on}`, diagram(graph).arrows[0].check.kind === 'graph' && def.edges.some(e => e.target === end.id && e.targetHandle === 'input_value_x1' && e.source === body.answer.node) && faults(graph).length === 0, faults(graph));
      const two = M.addExit(graph, 'type', 'a1', 's3', 'x9');
      check(`A a second exit is a second answer, ${on}`, two.macroDefs[0].exposedOutputs.map(p => p.portId).join() === 'x1,x9' && diagram(two).arrows[0].exits.length === 2 && faults(two).length === 0, faults(two));
      check(`A two exits cannot be a formula, ${on}`, M.setCheck(two, 'type', 'a1', { kind: 'always' }) === two);
      const lost = M.deleteElements(two, 'type', ['x1']);
      check(`A an exit that goes takes its answer along, ${on}`, lost.macroDefs[0].exposedOutputs.length === 1 && lost.macroDefs[0].edges.every(e => e.target !== end.id) && faults(lost).length === 0, faults(lost));
      const back = M.setCheck(graph, 'type', 'a1', { kind: 'always' });
      check(`A back to a formula: the graph is gone, ${on}`, back.macroDefs.length === 0 && faults(back).length === 0, faults(back));
      const opened = M.addGraph(m, { attributeId: 'type', role: 'enter', elementId: 's0' }, 'e');
      check(`A an action opened and left empty is not kept, ${on}`, opened.macroDefs.length === 1 && M.dropUntouched(opened, 'e').macroDefs.length === 0 && M.dropUntouched(fill(m, 'type', 'enter', 's0'), 'enter_s0').macroDefs.length === 1);
      check(`A an empty check stays: its arrow needs it, ${on}`, M.dropUntouched(M.openAsGraph(M.addArrow(m, 'type', 's0', 's2', 'n'), 'type', 'n', { nodes: [], edges: [] }, 'ck'), 'ck').macroDefs.length === 1);
      const event = M.addGraph(m, { attributeId: 'type', role: 'divided', elementId: 's0' }, 'v').macroDefs[0];
      check(`A "when divided" says which daughter, ${on}`, event.exposedInputs.map(p => p.portId).join() === 'do,daughterIndex');
    }
    {
      const full = ['enter', 'while', 'leave'].reduce((x, r) => fill(x, 'type', r, 's1'), fill(m, 'type', 'action', 'x1'));
      const gone = M.deleteElements(full, 'type', ['s1']);
      check(`A a deleted state takes its option, arrows and rules along, ${on}`, eq(find(gone, 'type').tagOptions, ['Stem', 'Blood', 'Skin']) && diagram(gone).arrows.map(a => a.id).join() === 'a2' && gone.macroDefs.length === 0 && faults(gone).length === 0, faults(gone));
      check(`A … and what names another state follows it, ${on}`, eq(find(gone, 'iron').parentValues, ['1']) && (agents ? gone.agentGraphNodes : gone.graphNodes)[1].data.config.constValue === '1');
      const left = M.deleteElements(m, 'type', ['s0']);
      check(`A a deleted state takes the arrows that leave it along, ${on}`, diagram(left).arrows.map(a => a.id).join() === 'a2' && faults(left).length === 0, faults(left));
      const orphan = M.deleteElements(m, 'type', ['s2']);
      check(`A an attribute only it had goes too, or is kept for all, ${on}`, !find(orphan, 'iron') && eq(find(M.deleteElements(m, 'type', ['s2'], 'keep'), 'iron') ?? 0, find(M.setOwner(m, 'iron', undefined), 'iron')) && M.attributesOnlyOf(m, 'type', new Set(['s2'])).length === 1 && M.attributesOnlyOf(m, 'type', new Set(['s1'])).length === 0);
      const inGroup = M.setBelongs(M.setBelongs(m, 'iron', '2', false), 'iron', 'g1', true);
      const without = M.deleteElements(inGroup, 'type', ['g1']);
      check(`A a deleted group leaves its states, and hands them its attributes, ${on}`, diagram(without).states.length === 4 && diagram(without).states.every(s => !s.groupId) && diagram(without).arrows.map(a => a.id).join() === 'a1' && eq(find(without, 'iron').parentValues, ['1', '2']) && faults(without).length === 0, faults(without));
      const nested = M.moveElements(M.addGroup(m, 'type', { x: 900, y: 300 }, undefined, 'g2'), 'type', {}, { g1: 'g2' });
      check(`A … and they move one level out, ${on}`, diagram(M.deleteElements(nested, 'type', ['g1'])).states[1].groupId === 'g2');
      const bare = M.removeDiagram(inGroup, 'type');
      check(`A without the diagram the tag and what belongs to its values stay, ${on}`, !find(bare, 'type').diagram && find(bare, 'type').tagOptions.length === 4 && eq(find(bare, 'iron').parentValues, ['1', '2']) && find(bare, 'iron').parentGroups === undefined && faults(bare).length === 0, faults(bare));
      check(`A deleting what is not there does nothing, ${on}`, M.deleteElements(m, 'type', ['nothing']) === m);
    }
    {
      const all = [['s0', '0'], ['s1', '1']].reduce((x, [, v]) => M.setBelongs(x, 'iron', v, true), m);
      const grouped = find(M.setBelongs(all, 'iron', 'g1', true), 'iron');
      check(`A a group ticked covers its states, ${on}`, eq(grouped.parentGroups, ['g1']) && eq(grouped.parentValues, ['0']));
      const owned = M.addOwnedAttribute(m, 'type', 'g1', 'o1'), more = M.addOwnedAttribute(owned, 'type', 's0', 'o2');
      check(`A + Attribute in a state or group, ${on}`, eq(find(owned, 'o1').parentGroups, ['g1']) && eq(find(more, 'o2').parentValues, ['0']) && find(more, 'o1').name !== find(more, 'o2').name && faults(more).length === 0, faults(more));
      const chain = M.setBelongs(M.setOwner(m, 'mood', 'type'), 'mood', '1', true);
      const { owners, loops } = M.possibleOwners(listOf(chain), find(chain, 'type'));
      check(`A an attribute cannot belong to itself through others, ${on}`, owners.map(a => a.id).join() === 'sick' && loops.map(x => `${x.attribute.id} ${x.via.id}`).join() === 'mood mood');
      check(`A the heading of a list, ${on}`, M.ownerLabel(listOf(m), find(m, 'iron')) === 'type: Blood' && M.ownerLabel(listOf(m), find(m, 'age')) === undefined && M.ownerLabel(listOf(all), find(all, 'iron')) === 'type: Stem, Nerve, Blood');
    }
    {
      const key = agents ? 'agentGraphNodes' : 'graphNodes', wires = agents ? 'agentGraphEdges' : 'graphEdges';
      const run = M.addRunNode(m, 'type', 'step', 'r');
      check(`A add the node, wired when the event is free, ${on}`, run[wires].some(e => e.source === 'root' && e.target === 'r') && M.runsOf(run, find(run, 'type')).step === 1 && M.runsOf(m, find(m, 'type')).step === 0);
      const second = M.addRunNode(run, 'mood', 'step', 'r2');
      check(`A … and left loose when it is not, not on top, ${on}`, !second[wires].some(e => e.target === 'r2') && second[key].filter(n => n.id.startsWith('r')).every((n, i, l) => l.every(o => o === n || Math.abs(o.position.x - n.position.x) >= 200 || Math.abs(o.position.y - n.position.y) >= 100)));
      if (agents) check('A add the Division Event with its node', M.runsOf(M.addRunNode(run, 'type', 'divided', 'r3'), find(run, 'type')).divided === 1);
    }
    { // The reducer's own cases, for an attribute with a diagram, and undo.
      const type = agents ? 'AGENT_ATTRIBUTE' : 'ATTRIBUTE';
      const s = store(M, fill(m, 'type', 'enter', 's0'));
      const before = s.model;
      s.dispatch({ type: `REMOVE_${type}`, id: 'type' });
      check(`A delete the attribute: its diagram and graphs go, ${on}`, !find(s.model, 'type') && s.model.macroDefs.length === 0 && !find(s.model, 'iron').parentAttributeId && faults(s.model).length === 0, faults(s.model));
      s.travel('undo');
      check(`A … and one undo brings all of it back, ${on}`, eq(s.model, before));
      s.dispatch({ type: `UPDATE_${type}`, id: 'type', changes: { type: 'integer' } });
      check(`A another type: no diagram, ${on}`, !find(s.model, 'type').diagram && s.model.macroDefs.length === 0 && faults(s.model).length === 0, faults(s.model));
      s.travel('undo');
      check(`A … and back, ${on}`, eq(s.model, before));
      s.dispatch({ type: `UPDATE_${type}`, id: 'type', changes: { tagOptions: ['Nerve', 'Stem', 'Blood', 'Skin', 'Bone'] } });
      check(`A options edited in the panel: the states follow, ${on}`, diagram(s.model).states.slice(0, 4).map(x => x.id).join() === 's1,s0,s2,s3' && faults(s.model).length === 0, faults(s.model));
      s.travel('undo');
      check(`A … and back again, ${on}`, eq(s.model, before));
      for (const e of ['a', 'ag', 'age']) s.edit(x => M.setCheck(x, 'type', 'a1', { kind: 'formula', expression: e, inputs: [] }), { key: 'formula a1' });
      s.travel('undo');
      check(`A typing is one step, ${on}`, eq(s.model, before));
      s.edit(x => fill(x, 'type', 'while', 's3'), { quiet: true });
      check(`A a quiet edit is no step, ${on}`, s.travel('undo') === undefined);
    }
    { // An undo takes back its own edit only, and knows where it was made.
      const s = store(M, m);
      M.setCurrentPlace({ graph: 'cells', scope: ['root', 'diagram:type'] });
      s.edit(x => M.deleteElements(x, 'type', ['s1']));
      M.setCurrentPlace({ graph: 'cells', scope: ['root'] });
      s.dispatch({ type: agents ? 'ADD_AGENT_ATTRIBUTE' : 'ADD_ATTRIBUTE', isModelAttribute: false });
      const count = listOf(s.model).length;
      const to = s.travel('undo');
      check(`A undo goes back to where the change was made, ${on}`, eq(to.place.scope, ['root', 'diagram:type']));
      check(`A … and leaves what was added since, ${on}`, listOf(s.model).length === count && eq(diagram(s.model), diagram(m)) && faults(s.model).length === 0, faults(s.model));
    }
    { // The settings of the agents, where nothing of a graph changes.
      const s = store(M, { ...m, centerBased: { enabled: true, momentum: 0.5 } }), set = changes => s.dispatch({ type: 'UPDATE_CENTER_BASED', changes }), cfg = () => JSON.stringify(s.model.centerBased);
      const start = cfg();
      for (const n of [0, 0.2, 0.25]) { set({ momentum: n }); s.edit(x => ({ ...x, seen: n }), { quiet: true }); } // as the editor writes sizes back
      set({ momentum: 0.25 });
      const typed = cfg();
      set({ adhesionStiffness: 1, choices: { attraction: true } });
      const one = cfg();
      set({ choices: { attraction: true, charge: true } });
      s.travel('undo');
      check(`A a click is a step of its own, ${on}`, cfg() === one, cfg());
      set({ choices: { attraction: true } });
      const at = { graph: 'cells', scope: ['root', 'diagram:type'] };
      M.setCurrentPlace(at);
      s.dispatch({ type: agents ? 'ADD_AGENT_ATTRIBUTE' : 'ADD_ATTRIBUTE', isModelAttribute: false });
      s.edit(x => ({ ...x, centerBased: { ...x.centerBased, maxSpeed: 3 } }), { quiet: true });
      const to = s.travel('undo'), left = s.model.centerBased;
      check(`A one click with two settings goes back at once, ${on}`, left.adhesionStiffness === undefined && left.choices === undefined && left.momentum === 0.25, cfg());
      check(`A … and leaves later settings, and the user where they are, ${on}`, left.maxSpeed === 3 && eq(to?.place, at), cfg());
      s.edit(x => { const { maxSpeed: _, ...rest } = x.centerBased; return { ...x, centerBased: rest }; }, { quiet: true });
      check(`A … as before the click, ${on}`, cfg() === typed, cfg());
      s.travel('undo');
      check(`A a typed number is one step, ${on}`, cfg() === start && s.model.seen === 0.25, `${cfg()} ${s.model.seen}`);
      check(`A a number that stays the same is no step, ${on}`, s.travel('undo') === undefined);
      s.travel('redo'); s.travel('redo');
      check(`A redo of settings, ${on}`, eq(JSON.parse(cfg()), JSON.parse(one)), cfg());
    }
    { // The same list changed again since: the edit added, or deleted, one of it.
      const type = agents ? 'ADD_AGENT_ATTRIBUTE' : 'ADD_ATTRIBUTE', s = store(M, m), ids = () => listOf(s.model).map(a => a.id);
      const key = agents ? 'agentAttributes' : 'attributes', last = attribute('last', 'integer');
      s.edit(x => ({ ...x, [key]: [...x[key], last] }), { quiet: true });
      s.edit(x => M.deleteElements(x, 'type', ['s2']));
      s.dispatch({ type, isModelAttribute: false });
      const added = ids().at(-1);
      s.travel('undo');
      check(`A undo: what the edit deleted is back in its place, ${on}`, ids().join() === `type,mood,age,sick,iron,last,${added}`, ids());
      s.edit(x => M.addOwnedAttribute(x, 'type', 's0', 'own'));
      s.dispatch({ type, isModelAttribute: false });
      s.travel('undo');
      check(`A undo: what the edit added is gone, ${on}`, ids().length === 8 && !ids().includes('own'), ids());
    }
    { // A drawing inside an action that was thrown away while empty.
      const s = store(M, M.addGraph(m, { attributeId: 'type', role: 'enter', elementId: 's0' }, 'e'));
      const def = s.model.macroDefs[0], place = { graph: 'cells', scope: ['root', 'diagram:type', 'e'] };
      M.pushSnapshot(place, def.nodes, def.edges, def);
      s.edit(x => ({ ...x, macroDefs: [{ ...def, nodes: [...def.nodes, node('k', 'setAttribute')] }] }), { quiet: true });
      s.travel('undo');
      s.edit(x => M.dropUntouched(x, 'e'), { quiet: true });
      const empty = s.model.macroDefs.length;
      s.travel('redo');
      check(`A redo fills an action that was thrown away, ${on}`, empty === 0 && s.model.macroDefs[0]?.nodes.length === 2);
    }
  }

  // What the side panels and the canvas do to a model with a diagram. F: duplicate.
  if (sections.includes('F')) for (const agents of [false, true]) {
    const on = agents ? 'agents' : 'cells', type = agents ? 'AGENT_ATTRIBUTE' : 'ATTRIBUTE';
    const self = { attributeId: 'type', attr_1: 'age' };
    let m = fill(drawn(agents), 'type', 'enter', 's1', self);
    m = fill(m, 'type', 'while', 'g1', { attributeId: 'age' });
    m = M.setCheck(m, 'type', 'a2', { kind: 'formula', expression: 'here and other', inputs: [{ name: 'here', kind: 'state', attributeId: 'type', stateId: 'g1' }, { name: 'other', kind: 'attribute', attributeId: 'mood', test: { op: '==', value: '1' } }] });
    m = M.openAsGraph(m, 'type', 'a1', M.formulaAsGraph(m, 'type', 'a1', 'f'));
    m = M.addExit(m, 'type', 'a1', 's2');
    // A macro in a rule: one about the tag itself, inside another, and one that is not.
    const macro = (id, nodes) => ({ id, name: id, nodes, edges: [], exposedInputs: [], exposedOutputs: [] });
    m = { ...m, macroDefs: [...m.macroDefs.map(d => (d.id === 'enter_s1' ? { ...d, nodes: [...d.nodes, node('i1', 'macro', { macroDefId: 'outer' }), node('i2', 'macro', { macroDefId: 'plain' })] } : d)),
      macro('outer', [node('i3', 'macro', { macroDefId: 'inner' })]), macro('inner', [node('i4', 'isInState', { attributeId: 'type', stateId: 's3' })]), macro('plain', [node('i5', 'setAttribute', { attributeId: 'age' })])] };
    const s = store(M, m);
    s.dispatch({ type: `DUPLICATE_${type}`, sourceId: 'type' });
    const after = s.model, copy = listOf(after).at(-1), d = copy.diagram ?? { states: [], groups: [], arrows: [] };
    const old = find(m, 'type').diagram, place = id => { const at = [...old.states, ...old.groups].findIndex(x => x.id === id); return [...d.states, ...d.groups][at]?.id; };
    check(`F the copy holds together, ${on}`, faults(after).length === 0, faults(after));
    check(`F the original is as it was, ${on}`, eq({ ...after, attributes: m.attributes, agentAttributes: m.agentAttributes, macroDefs: after.macroDefs.slice(0, m.macroDefs.length) }, m) && eq(find(after, 'type'), find(m, 'type')));
    check(`F the copy is drawn as the original, ${on}`, copy.name === 'type (copy)' && eq(copy.tagOptions, find(m, 'type').tagOptions) && eq(d.states.map(x => [x.x, x.y, x.groupId]), old.states.map(x => [x.x, x.y, x.groupId && place(x.groupId)]))
      && eq(d.arrows.map(a => [a.from, a.exits.map(x => x.to)]), old.arrows.map(a => [place(a.from), a.exits.map(x => place(x.to))])));
    const its = after.macroDefs.filter(x => x.owner?.attributeId === copy.id), graphOf = role => its.find(x => x.owner.role === role) ?? { nodes: [], edges: [], exposedOutputs: [] };
    check(`F it has its own graphs, ${on}`, eq(its.map(x => x.owner.role).sort(), m.macroDefs.filter(x => x.owner).map(x => x.owner.role).sort()), its.map(x => x.owner.role));
    check(`F what a rule says about the tag it says about the copy, ${on}`, graphOf('enter').nodes.some(n => n.data.config.attributeId === copy.id && n.data.config.attr_1 === 'age'));
    check(`F … and what it says about others stays, ${on}`, graphOf('while').nodes.some(n => n.data.config.attributeId === 'age'));
    const [here, other] = d.arrows[1]?.check.inputs ?? [];
    check(`F a formula asks for its own state, ${on}`, here?.attributeId === copy.id && here.stateId === place('g1') && other.attributeId === 'mood', JSON.stringify(here));
    check(`F the drawn check still leads to its exits, ${on}`, graphOf('check').edges.some(e => e.targetHandle.endsWith(`_${d.arrows[0]?.exits[0].id}`)));
    const def = id => after.macroDefs.find(x => x.id === id), inside = x => (x?.nodes ?? []).filter(n => n.data.nodeType === 'macro').map(n => n.data.config.macroDefId);
    const [outer, plain] = inside(graphOf('enter')), asks = def(inside(def(outer))[0])?.nodes[0].data.config ?? {};
    check(`F a macro in a macro that asks for the state asks the copy, ${on}`, asks.attributeId === copy.id && asks.stateId === place('s3'), JSON.stringify(asks));
    check(`F a macro that is not about the tag is shared, ${on}`, plain === 'plain' && after.macroDefs.length === m.macroDefs.length + its.length + 2);
    s.travel('undo');
    check(`F undo takes the copy back, ${on}`, eq(s.model, m));
    s.travel('redo');
    check(`F redo makes the same copy, ${on}`, eq(s.model, after));
    s.dispatch({ type: `DUPLICATE_${type}`, sourceId: 'iron' });
    const iron = listOf(s.model).at(-1);
    check(`F a copy of what belongs to a state belongs to it too, ${on}`, iron.parentAttributeId === 'type' && eq(iron.parentValues, find(m, 'iron').parentValues) && eq(s.travel('undo')?.model, after));
    const list = listOf(after).length;
    s.dispatch({ type: `DUPLICATE_${type}`, sourceId: 'age' });
    check(`F a plain attribute is copied as ever, ${on}`, listOf(s.model).length === list + 1 && s.model.macroDefs === after.macroDefs);
  }

  // G: what a formula names is deleted, or gets another type.
  if (sections.includes('G')) for (const agents of [false, true]) {
    const on = agents ? 'agents' : 'cells', type = agents ? 'AGENT_ATTRIBUTE' : 'ATTRIBUTE';
    const input = {
      count: { name: 'count', kind: 'neighborCount', neighborhoodId: 'hood', attributeId: 'sick', test: { op: '==', value: 'true' } },
      crowd: { name: 'crowd', kind: 'agentCount', among: 'bonded', attributeId: 'sick', test: { op: '==', value: 'true' } },
      level: { name: 'level', kind: 'indicator', indicatorId: 'level' },
      limit: { name: 'limit', kind: 'modelAttribute', attributeId: 'limit' },
      sick: { name: 'sick', kind: 'attribute', attributeId: 'sick', test: { op: '==', value: 'true' } },
    };
    let m = drawn(agents);
    m = { ...m, indicators: [{ id: 'level', name: 'level', kind: 'standalone', dataType: 'integer', defaultValue: '0', accumulationMode: 'per-generation' }], attributes: [...m.attributes, attribute('limit', 'integer', { isModelAttribute: true })] };
    m = M.setCheck(m, 'type', 'a1', { kind: 'formula', expression: 'sick', inputs: Object.values(input) });
    const now = model => Object.fromEntries(diagram(model).arrows[0].check.inputs.map(x => [x.name, x]));
    const clean = store(M, m);
    const after = action => { const s = store(M, m); s.dispatch(action); const x = s.model; s.travel('undo'); return { model: x, back: eq(s.model, m), names: eq((s.travel('redo'), s.model), x) }; };
    const cases = [
      ['a neighborhood', { type: 'REMOVE_NEIGHBORHOOD', id: 'hood' }, x => x.count.neighborhoodId === '' && x.count.attributeId === 'sick'],
      ['an indicator', { type: 'REMOVE_INDICATOR', id: 'level' }, x => x.level.indicatorId === ''],
      ['a model attribute', { type: 'REMOVE_ATTRIBUTE', id: 'limit' }, x => x.limit.attributeId === '' && x.sick.attributeId === 'sick'],
      ['an attribute', { type: `REMOVE_${type}`, id: 'sick' }, x => x.count.attributeId === '' && x.crowd.attributeId === '' && x.sick.attributeId === '' && x.limit.attributeId === 'limit'],
      ['another type', { type: `UPDATE_${type}`, id: 'sick', changes: { type: 'integer' } }, x => x.sick.attributeId === 'sick' && x.sick.test.value === '' && x.count.test.value === '' && x.crowd.test.value === ''],
    ];
    for (const [what, action, right] of cases) {
      const r = after(action);
      check(`G ${what}: the formula names nothing instead, ${on}`, right(now(r.model)), JSON.stringify(now(r.model)));
      check(`G ${what}: undo and redo, ${on}`, r.back && r.names, `undo ${r.back}, redo ${r.names}`);
      const run = M.addRunNode(r.model, 'type', 'step');
      check(`G ${what}: the arrow says so, ${on}`, M.machineProblems(run, 'type').some(p => p.at === 'a1'), JSON.stringify(M.machineProblems(run, 'type').map(p => p.text)));
    }
    clean.dispatch({ type: `UPDATE_${type}`, id: 'age', changes: { type: 'float' } });
    check(`G a whole number made a decimal keeps its tests, ${on}`, diagram(clean.model) === diagram(m));
  }

  // H: a change on the canvas that brings or removes a macro is ONE step.
  if (sections.includes('H')) {
    const m = drawn(false), place = { graph: 'cells', scope: ['root'] };
    const def = id => ({ id, name: id, nodes: [], edges: [], exposedInputs: [], exposedOutputs: [] });
    const canvas = (s, nodes) => s.dispatch({ type: 'SET_GRAPH', nodes, edges: s.model.graphEdges });
    const change = (s, action, nodes) => { M.pushSnapshot(place, s.model.graphNodes, s.model.graphEdges); for (const a of action) s.dispatch(a); canvas(s, nodes); };
    const s = store(M, m), trail = [m];
    change(s, [{ type: 'ADD_MACRO', macro: def('one') }, { type: 'ADD_MACRO', macro: def('two') }], [...m.graphNodes, node('x', 'macro', { macroDefId: 'one' })]);
    trail.push(s.model);
    s.edit(x => M.renameElement(x, 'type', 's0', 'Seed'));
    trail.push(s.model);
    change(s, [{ type: 'IMPORT_MACRO_BUNDLE', macros: [def('three')], elements: { attributes: [attribute('new', 'integer')] } }], [...s.model.graphNodes, node('y', 'macro', { macroDefId: 'three' })]);
    trail.push(s.model);
    change(s, [{ type: 'REMOVE_MACRO', id: 'one' }], s.model.graphNodes.filter(n => n.id !== 'x'));
    trail.push(s.model);
    check('H the macros came and went', eq(s.model.macroDefs.map(d => d.id), ['two', 'three']) && find(s.model, 'new'));
    let bad = '';
    for (const round of [1, 2]) {
      for (let k = 3; k >= 0; k--) { s.travel('undo'); if (!eq(s.model, trail[k])) bad ||= `undo to ${k}, round ${round}`; }
      for (let k = 1; k <= 4; k++) { s.travel('redo'); if (!eq(s.model, trail[k])) bad ||= `redo to ${k}, round ${round}`; }
    }
    check('H one step back and forth each, the macro with its node', !bad, bad);
    // An edit that is not a step is made in the macro too that has just been removed.
    const holds = { ...def('holds'), nodes: [node('c', 'getConstant', { constType: 'tag', tagAttributeId: 'mood', constValue: '1' })] };
    const t = store(M, { ...m, macroDefs: [...m.macroDefs, holds] });
    change(t, [{ type: 'REMOVE_MACRO', id: 'holds' }], m.graphNodes.slice(0, 1));
    t.dispatch({ type: 'UPDATE_ATTRIBUTE', id: 'mood', changes: { tagOptions: ['angry', 'calm'] } });
    t.travel('undo');
    check('H an edit in between is in every entry', t.model.graphNodes.length === m.graphNodes.length && t.model.macroDefs.find(d => d.id === 'holds')?.nodes[0].data.config.constValue === '0');
  }

  if (sections.includes('B')) for (const agents of [false, true]) for (let seed = 1; seed <= 6; seed++) {
    const on = `${agents ? 'agents' : 'cells'}, seed ${seed}`;
    let r = seed * 7919;
    const next = n => { r = (Math.imul(r, 1103515245) + 12345) >>> 0; return (r >>> 8) % n; };
    const one = l => l[next(l.length)];
    const s = store(M, drawn(agents));
    const tag = () => one(listOf(s.model).filter(a => a.type === 'tag')).id;
    const dia = id => find(s.model, id)?.diagram;
    const place = id => one([...dia(id).states, ...dia(id).groups])?.id;
    const spot = () => ({ x: next(900), y: next(700) });
    const used = new Map();
    const type = agents ? 'AGENT_ATTRIBUTE' : 'ATTRIBUTE';
    const EDITS = {
      addDiagram: id => M.addDiagram(s.model, id),
      addState: id => M.addState(s.model, id, spot(), one([undefined, ...dia(id).groups.map(g => g.id)])),
      addGroup: id => M.addGroup(s.model, id, spot(), one([undefined, ...dia(id).groups.map(g => g.id)])),
      rename: id => M.renameElement(s.model, id, place(id), one(['Stem', 'Bone', 'Fat', `n${next(20)}`])),
      move: id => { const e = place(id); return M.moveElements(s.model, id, { [e]: spot() }, next(2) ? { [e]: one([undefined, ...dia(id).groups.map(g => g.id)]) } : {}); },
      resize: id => M.resizeGroup(s.model, id, one(dia(id).groups)?.id, { w: next(500), h: next(500) }),
      out: id => M.moveOutOfGroup(s.model, id, place(id)),
      comment: id => M.addComment(s.model, id, spot()),
      write: id => M.changeComment(s.model, id, one(dia(id).comments ?? [])?.id, { text: `t${next(9)}`, w: next(400), h: next(300) }),
      moveComment: id => { const c = one(dia(id).comments ?? []); return c ? M.moveElements(s.model, id, { [c.id]: spot() }) : s.model; },
      color: id => M.colorStates(s.model, id, [place(id), place(id)], one([undefined, '#c0504d', '#4a7fc1'])),
      asView: id => M.colorAsView(s.model, id, one([undefined, 'v'])),
      start: id => M.startIn(s.model, id, one(dia(id).states)?.id),
      groupStart: id => M.startOfGroup(s.model, id, one(dia(id).groups)?.id, one(dia(id).states)?.id),
      addArrow: id => M.addArrow(s.model, id, place(id), place(id)),
      moveEnd: id => { const a = one(dia(id).arrows); return a ? M.moveArrowEnd(s.model, id, one([a.id, ...a.exits.map(x => x.id)]), place(id)) : s.model; },
      order: id => M.reorderArrow(s.model, id, one(dia(id).arrows)?.id, one([undefined, ...dia(id).arrows.map(a => a.id)])),
      check: id => M.setCheck(s.model, id, one(dia(id).arrows)?.id, one([{ kind: 'always' }, { kind: 'formula', expression: 'v', inputs: [{ name: 'v', kind: 'attribute', attributeId: 'mood', test: { op: '==', value: '1' } }] },
        { kind: 'formula', expression: 'here', inputs: [{ name: 'here', kind: 'state', attributeId: id, stateId: place(id) ?? '' }] },
        { kind: 'formula', expression: 'n > level', inputs: [{ name: 'n', kind: 'neighborCount', neighborhoodId: 'hood', attributeId: id, test: { op: '==', value: '0' } }, { name: 'level', kind: 'indicator', indicatorId: 'level' }] }])),
      asGraph: id => { const a = one(dia(id).arrows); return a ? M.openAsGraph(s.model, id, a.id, M.formulaAsGraph(s.model, id, a.id, `f${next(1e9)}_`)) : s.model; },
      addExit: id => M.addExit(s.model, id, one(dia(id).arrows)?.id, place(id)),
      rule: id => { const role = one(['enter', 'while', 'leave', 'divided']), e = place(id); return e && !s.model.macroDefs.some(d => d.id === `${role}_${e}`) ? fill(s.model, id, role, e) : s.model; },
      action: id => { const a = one(dia(id).arrows), x = a && one(a.exits); return x && !s.model.macroDefs.some(d => d.id === `action_${x.id}`) ? fill(s.model, id, 'action', x.id) : s.model; },
      delete: id => M.deleteElements(s.model, id, [one([place(id), one(dia(id).arrows)?.id, one(dia(id).arrows)?.exits[0]?.id, one(dia(id).comments ?? [])?.id])].filter(Boolean), one(['delete', 'keep'])),
      deleteMany: id => M.deleteElements(s.model, id, [place(id), place(id), one(dia(id).arrows)?.id].filter(Boolean), one(['delete', 'keep'])),
      owner: () => { const a = one(['iron', 'age', 'mood', 'type', 'sick']), all = listOf(s.model); return find(s.model, a) ? M.setOwner(s.model, a, one([undefined, ...M.possibleOwners(all, find(s.model, a)).owners.map(x => x.id)])) : s.model; },
      belongs: () => { const a = one(listOf(s.model).filter(x => x.parentAttributeId)); if (!a) return s.model; const p = find(s.model, a.parentAttributeId); const element = one([...(p.tagOptions ?? ['true', 'false']).map((o, i) => (p.type === 'tag' ? String(i) : o)), ...(p.diagram?.groups.map(g => g.id) ?? [])]); return element ? M.setBelongs(s.model, a.id, element, next(3) > 0) : s.model; },
      duplicate: id => (listOf(s.model).length < 12 ? s.dispatch({ type: `DUPLICATE_${type}`, sourceId: find(s.model, 'iron')?.parentAttributeId && next(3) === 0 ? 'iron' : id }) : s.model),
      ownedAttribute: id => (listOf(s.model).length < 12 ? M.addOwnedAttribute(s.model, id, place(id)) : s.model),
      removeDiagram: id => (next(8) ? s.model : M.removeDiagram(s.model, id)),
      run: id => M.addRunNode(s.model, id, one(agents ? ['step', 'divided'] : ['step'])),
    };
    const PANEL = {
      options: id => { const o = [...find(s.model, id).tagOptions]; const k = next(4); if (k === 0) o.reverse(); else if (k === 1) o.splice(next(o.length), 1); else if (k === 2) o.push(`p${next(99)}`); else o[next(o.length)] = `q${next(99)}`; s.dispatch({ type: `UPDATE_${type}`, id, changes: { tagOptions: o } }); },
      retype: id => { if (next(12) === 0) { s.dispatch({ type: `UPDATE_${type}`, id, changes: { type: 'integer' } }); s.dispatch({ type: `UPDATE_${type}`, id, changes: { type: 'tag', tagOptions: ['a', 'b'], defaultValue: '0' } }); } },
      remove: () => { const a = one(listOf(s.model).filter(x => x.id !== 'type')); if (a && next(6) === 0) s.dispatch({ type: `REMOVE_${type}`, id: a.id }); },
    };
    let trail = [s.model], broken = '', history = '';
    for (let step = 0; step < 400 && !broken && !history; step++) {
      const id = tag(), was = s.model;
      if (next(9) === 0) {
        const what = one(Object.keys(PANEL));
        PANEL[what](id);
        if (s.model !== was) { // Two of these within a second are one step: end the step.
          trail = [s.model]; M.clearHistory(); used.set(what, (used.get(what) ?? 0) + 1);
        }
      } else {
        const what = one(Object.keys(EDITS).filter(k => dia(id) || k === 'addDiagram' || k === 'owner' || k === 'belongs'));
        const model = EDITS[what](id);
        s.edit(() => model);
        if (s.model !== was) { trail.push(s.model); used.set(what, (used.get(what) ?? 0) + 1); }
        else if (next(4)) continue;
        const f = faults(s.model);
        if (f.length > 0) broken = `after ${what} (step ${step}): ${f[0]}`;
      }
      if (trail.length > 40) {
        for (let k = trail.length - 2; k >= 0 && !history; k--) { s.travel('undo'); if (!eq(s.model, trail[k])) history = `undo to ${k}`; }
        for (let k = 1; k < trail.length && !history; k++) { s.travel('redo'); if (!eq(s.model, trail[k])) history = `redo to ${k}`; }
        trail = [s.model]; M.clearHistory();
      }
    }
    check(`B random edits hold together, ${on}`, !broken, broken);
    check(`B undo and redo pass the same models, ${on}`, !history, history);
    check(`B the edits did happen, ${on}`, [...used.values()].reduce((a, b) => a + b, 0) > 150 && used.size >= 18, JSON.stringify([...used]));
  }

  if (sections.includes('C')) for (const agents of [false, true]) {
    const on = agents ? 'agents' : 'cells', label = t => `<${t}>`;
    const m = fill(fill(fill(M.moveElements(drawn(agents), 'type', {}, {}), 'type', 'enter', 's2'), 'type', 'while', 's2'), 'type', 'action', 'x1');
    const dead = M.deletionOf(m, 'type', ['s2'], label);
    check(`C a state: its rules, its attribute, who names it, ${on}`, eq(dead.also, ['the “enter” and “while here” rules of Blood']) && dead.owned.map(a => a.id).join() === 'iron' && eq(dead.uses, ['a <getConstant> node']), JSON.stringify(dead));
    const next = M.deletionOf(m, 'type', ['s1'], label);
    check(`C a state: its arrows, ${on}`, eq(next, { also: ['the arrow Stem → Nerve'], owned: [], within: [], uses: [] }), JSON.stringify(next));
    const first = M.deletionOf(m, 'type', ['s0'], label);
    check(`C the start, ${on}`, first.also.includes('the start: new ones will start in Nerve'), JSON.stringify(first));
    const group = M.deletionOf(m, 'type', ['g1'], label);
    check(`C a group, ${on}`, eq(group, { also: ['the arrow Group 1 → Skin'], owned: [], within: [], uses: [] }), JSON.stringify(group));
    check(`C an arrow with an action, ${on}`, eq(M.deletionOf(m, 'type', ['a1'], label).also, ['the graph “Stem → Nerve: action”']) && M.isHarmless(M.deletionOf(m, 'type', ['a2'], label)));
    const exits = M.addExit(M.openAsGraph(m, 'type', 'a1', { nodes: [], edges: [] }, 'ck'), 'type', 'a1', 's3', 'x9');
    check(`C one exit of several, ${on}`, eq(M.deletionOf(exits, 'type', ['s3'], label).also, ['one exit of the arrow from Stem, to Skin', 'the arrow Group 1 → Skin']), JSON.stringify(M.deletionOf(exits, 'type', ['s3'], label)));
    const plain = M.addState(m, 'type', { x: 0, y: 900 }, undefined, 'lone');
    check(`C a state nothing depends on: no question, ${on}`, M.isHarmless(M.deletionOf(plain, 'type', ['lone'], label)));
    const key = agents ? 'agentGraphNodes' : 'graphNodes';
    const uses = { ...m, [key]: m[key].map(n => (n.id === 'is' ? node('is', 'isInState', { attributeId: 'type', stateId: 's3' }) : n)), indicators: [{ id: 'i', name: 'Census', kind: 'linked', linkedAttributeId: 'type', dataType: 'integer', trackedValues: ['Skin'] }] };
    check(`C an Is In State and an indicator that name it, ${on}`, eq(M.deletionOf(uses, 'type', ['s3'], label).uses, ['a <isInState> node', 'the indicator “Census”']), JSON.stringify(M.deletionOf(uses, 'type', ['s3'], label)));
    const inGroup = { ...m, [key]: m[key].map(n => (n.id === 'is' ? node('is', 'isInState', { attributeId: 'type', stateId: 'g1' }) : n)) };
    check(`C an Is In State that names a group, ${on}`, eq(M.deletionOf(inGroup, 'type', ['g1'], label).uses, ['a <isInState> node']), JSON.stringify(M.deletionOf(inGroup, 'type', ['g1'], label)));
    const all = M.deletionOfDiagram(M.addRunNode(m, 'type', 'step'), 'type', false, label);
    check(`C the diagram, ${on}`, eq(all.also, ['1 group', '2 arrows', '3 graphs of rules and checks']) && all.owned.length === 0 && all.uses.length === 2, JSON.stringify(all));
    const another = t => M.deletionOfDiagram(m, 'type', false, label, t).also.slice(3);
    check(`C another type lets go what belonged to it, ${on}`, eq([another('integer'), another('bool'), all.also.slice(3)], [[`iron: it will belong to every ${agents ? 'agent' : 'cell'}`], ['what iron belongs to: it has to be chosen again'], []]), JSON.stringify([another('integer'), another('bool')]));
    check(`C the attribute, ${on}`, M.deletionOfDiagram(m, 'type', true, label).owned.map(a => a.id).join() === 'iron');
  }

  if (sections.includes('D')) for (const agents of [false, true]) {
    const on = agents ? 'agents' : 'cells';
    const run = M.addRunNode(drawn(agents), 'type', 'step', 'r');
    const say = (m, at) => M.machineProblems(m, 'type').filter(p => at === undefined || p.at === at).map(p => `${p.warning ? 'W' : 'E'} ${p.at ?? '-'} ${p.text}`);
    const has = (name, m, at, words, warning = false) => check(`D ${name}, ${on}`, M.machineProblems(m, 'type').some(p => p.at === at && !!p.warning === warning && p.text.includes(words)), JSON.stringify(say(m)));
    const none = (name, m, words) => check(`D ${name}, ${on}`, !say(m).some(t => t.includes(words)), JSON.stringify(say(m)));
    check(`D the start: only that nothing leads to Blood, ${on}`, eq(say(run).map(t => t.slice(0, 4)), ['W s2']), JSON.stringify(say(run)));
    has('a new arrow is an error', M.addArrow(run, 'type', 's3', 's0', 'n'), 'n', 'no condition');
    {
      const two = M.setCheck(M.addArrow(run, 'type', 's3', 's0', 'n'), 'type', 'a1', { kind: 'formula', expression: 'agee > 1', inputs: [{ name: 'age', kind: 'attribute', attributeId: 'age' }] });
      check(`D every arrow says its own, ${on}`, say(two, 'n').length === 1 && say(two, 'a1').length === 1 && say(two, 'a1')[0].includes('no input called "agee"'), JSON.stringify(say(two)));
    }
    has('an attribute that is gone', M.modelReducer({ model: run, modelVersion: 1 }, { type: agents ? 'REMOVE_AGENT_ATTRIBUTE' : 'REMOVE_ATTRIBUTE', id: 'age' }).model, 'a1', 'attribute is missing');
    has('a check that writes', fill(M.openAsGraph(M.addArrow(run, 'type', 's3', 's0', 'n'), 'type', 'n', { nodes: [], edges: [] }, 'check_n'), 'type', 'check', 'n'), 'n', 'Set Attribute');
    has('a check that leads nowhere', M.openAsGraph(M.addArrow(run, 'type', 's3', 's0', 'n'), 'type', 'n', { nodes: [], edges: [] }, 'ck'), 'n', 'never fires');
    {
      const self = fill(run, 'type', 'while', 's0');
      const loop = { ...self, macroDefs: self.macroDefs.map(d => ({ ...d, nodes: d.nodes.map(n => (n.data.nodeType === 'setAttribute' ? node(n.id, 'runStateMachine', { attributeId: 'type' }) : n)) })) };
      has('a machine that runs itself', loop, undefined, 'runs itself');
    }
    has('no node runs it', drawn(agents), undefined, 'no node runs', true);
    {
      const key = agents ? 'agentGraphNodes' : 'graphNodes', wires = agents ? 'agentGraphEdges' : 'graphEdges';
      const wire = (id, a, out, b, into) => ({ id, source: a, sourceHandle: `output_flow_${out}`, target: b, targetHandle: `input_flow_${into}` });
      const r2 = node('r2', 'runStateMachine', { attributeId: 'type' });
      has('run twice in a row', { ...run, [key]: [...run[key], r2], [wires]: [...run[wires], wire('w', 'r', 'next', 'r2', 'do')] }, undefined, 'more than once', true);
      const either = { ...run, [key]: [...run[key], r2, node('if', 'conditional')], [wires]: [wire('w0', 'root', 'do', 'if', 'check'), wire('w1', 'if', 'then', 'r', 'do'), wire('w2', 'if', 'else', 'r2', 'do')] };
      none('run in one of two branches', either, 'more than once');
      none('… counts as run', either, 'no node runs');
      const loose = { ...run, [wires]: [] };
      has('a node that is not wired does not count', loose, undefined, 'no node runs', true);
      // Run from a rule of another diagram.
      const outer = fill(M.addRunNode({ ...run, [key]: run[key].filter(n => n.id !== 'r'), [wires]: [] }, 'mood', 'step', 'rm'), 'mood', 'x', 'x');
      const withMood = M.addDiagram(outer, 'mood'), s = find(withMood, 'mood').diagram.states[0].id;
      const inner = fill(withMood, 'mood', 'while', s);
      none('run by a rule of another diagram', { ...inner, macroDefs: inner.macroDefs.map(d => ({ ...d, nodes: d.nodes.map(n => (n.data.nodeType === 'setAttribute' ? node(n.id, 'runStateMachine', { attributeId: 'type' }) : n)) })) }, 'no node runs');
    }
    {
      const late = M.setCheck(M.addArrow(run, 'type', 's1', 's2', 'late'), 'type', 'late', { kind: 'always' });
      has('an arrow behind one that always fires, also of the group around it', late, 'late', 'never tested', true);
      none('… but not one from outside', M.setCheck(M.addArrow(run, 'type', 's3', 's2', 'late'), 'type', 'late', { kind: 'always' }), 'never tested');
      none('a state the default starts in needs no arrow', M.startIn(run, 'type', 's2'), 's2 no arrow leads');
    }
    has('a rule that uses what the state does not have', fill(run, 'type', 'while', 's1', { attributeId: 'iron' }), 's1', '“iron”', true);
    has('… in a further row of the node', fill(run, 'type', 'while', 's1', { attributeId: 'age', attr_2: 'iron' }), 's1', '“iron”', true);
    {
      const byId = (wired) => { const m = fill(run, 'type', 'while', 's1', { attributeId: 'iron' }); return { ...m, macroDefs: m.macroDefs.map(d => ({ ...d, nodes: d.nodes.map(n => (n.data.nodeType === 'setAttribute' ? node(n.id, 'getAgentAttribute', n.data.config) : n)), edges: wired && d.edges.length ? [...d.edges, { id: 'w', source: d.nodes[0].id, target: d.edges[0].target, sourceHandle: 'output_value_x', targetHandle: 'input_value_agentId' }] : d.edges })) }; };
      has('… read by id with no agent named, which is itself', byId(false), 's1', '“iron”', true);
      none('… but not of another agent', byId(true), '“iron”');
    }
    none('… and none where it has it', fill(run, 'type', 'while', 's2', { attributeId: 'iron' }), '“iron”');
    const into = M.setCheck(M.addArrow(run, 'type', 's0', 's2', 'to'), 'type', 'to', { kind: 'formula', expression: 'v > 1', inputs: [{ name: 'v', kind: 'attribute', attributeId: 'iron' }] });
    has('a check cannot read what only the next state has', into, 'to', '“iron”', true);
    const exit = find(into, 'type').diagram.arrows.at(-1).exits[0].id;
    none('the action can write it', M.setCheck(fill(into, 'type', 'action', exit, { attributeId: 'iron' }), 'type', 'to', { kind: 'always' }), '“iron”');
    if (agents) {
      const born = fill(run, 'type', 'divided', 's0');
      has('nothing runs “when divided”', born, undefined, 'Division Event', true);
      none('something does', M.addRunNode(born, 'type', 'divided'), 'Division Event');
    } else {
      const skip = m => ({ ...m, properties: { ...m.properties, skipIsolatedEmpty: { enabled: true, emptyAttributeId: 'type', emptyValue: '0' } } });
      has('an empty cell that is skipped leaves without a neighbour', skip(run), 'a1', 'Skip Isolated Empty Cells', true);
      has('… and has a “while here”', skip(fill(run, 'type', 'while', 's0')), 's0', 'Skip Isolated Empty Cells', true);
      none('… not when it looks around', skip(M.setCheck(run, 'type', 'a1', { kind: 'formula', expression: 'n > 1', inputs: [{ name: 'n', kind: 'neighborCount', neighborhoodId: 'hood', attributeId: 'age', test: { op: '>', value: '1' } }] })), 'a1 it can fire');
    }
  }

  if (sections.includes('E')) {
    const text = (what, got, want) => check(`E ${what}`, got === want, `${JSON.stringify(got)}, not ${JSON.stringify(want)}`);
    const base = M.addDiagram(startModel(true), 'type');
    const nearby = { name: 'nearby', kind: 'agentCount', among: 'nearby', radius: '3' }, luck = { name: 'x', kind: 'random', min: '0', max: '1' };
    // Words
    for (const [source, word] of [['Red cell', 'red_cell'], ['2nd', '_2nd'], ['And', '_and'], ['  é ', 'input'], ['age', 'age3']]) text(`a word for “${source}”`, M.wordFor(source, ['age', 'age2']), word);
    const two = { kind: 'formula', expression: 'age > 3 AND NOT (ages < age)', inputs: [{ name: 'age', kind: 'random', min: '0', max: '1' }, { name: 'ages', kind: 'random', min: '0', max: '1' }] };
    text('renaming an input changes whole words only', M.renameInput(two, 0, 'years').expression, 'years > 3 AND NOT (ages < years)');
    const calls = { ...two, inputs: two.inputs.map((x, i) => (i === 0 ? { ...x, name: 'max' } : x)), expression: 'max(max, ages) > 2 * max AND max (1, 2) > 0' };
    text('renaming an input leaves the function of that name', M.renameInput(calls, 0, 'most').expression, 'max(most, ages) > 2 * most AND max (1, 2) > 0');
    text('a function is no use of an input of that name', M.unusedInputs({ ...calls, expression: 'max(ages, 2) > 1' }).map(x => x.name).join(), 'max');
    check('E a name that is taken renames nothing', M.renameInput(two, 0, 'ages') === two);
    for (const [name, fine] of [['ages', false], ['', false], ['a b', false], ['3a', false], ['OR', false], ['years', true], ['age', true]]) check(`E is “${name}” a name`, (M.wordProblem(two.inputs, 0, name) === undefined) === fine);
    text('an input nothing uses', M.unusedInputs({ ...two, expression: 'ages > 1' }).map(x => x.name).join(), 'age');
    // An input that reads something else
    const start = { kind: 'formula', expression: 'type', inputs: [{ name: 'type', kind: 'attribute', attributeId: 'type', test: { op: '==', value: '0' } }] };
    const near = M.changeInput(base, start, 0, { ...nearby, name: '' });
    text('an untouched name follows the choice', near.inputs[0].name, 'nearby');
    text('an untouched condition follows it too', near.expression, 'nearby > 0');
    text('… to a random number', M.changeInput(base, near, 0, { ...luck, name: '' }).expression, 'luck < 0.1');
    const mine = M.changeInput(base, { ...start, expression: 'NOT kind', inputs: [{ ...start.inputs[0], name: 'kind' }] }, 0, { ...nearby, name: '' });
    text('a name the user gave stays', `${mine.inputs[0].name}: ${mine.expression}`, 'kind: NOT kind');
    text('a condition the user wrote stays, with the new name', M.changeInput(base, { ...start, expression: 'NOT type' }, 0, { ...nearby, name: '' }).expression, 'NOT nearby');
    // How an input is read out
    text('an input in words', M.inputText(base, 'type', { ...nearby, attributeId: 'type', test: { op: '!=', value: '2' } }), 'nearby agents, within 3, where type is not Blood');
    text('… of an attribute that is gone', M.inputText(base, 'type', { name: 'a', kind: 'attribute', attributeId: 'gone' }), 'attribute (deleted)');
    text('a long formula is cut', M.shortened('a'.repeat(30)).length, 24);
    text('a short one is not', M.shortened('a > 1'), 'a > 1');

    // The list of states: what is in a group follows it, one step further in
    let grouped = M.addGroup(M.addGroup(base, 'type', { x: 0, y: 300 }, undefined, 'outer'), 'type', { x: 20, y: 340 }, 'outer', 'inner');
    grouped = M.addState(grouped, 'type', { x: 40, y: 380 }, 'inner', 'deep');
    text('the list of states', M.outline(find(grouped, 'type').diagram).slice(4).map(l => `${l.depth}${l.id}${l.group ? '*' : ''}`).join(' '), '0outer* 1inner* 2deep');

    // What belongs to what belongs to it
    let chain = M.setBelongs(M.setOwner(base, 'mood', 'type'), 'mood', '1', true);
    chain = M.setBelongs(M.setOwner(chain, 'age', 'mood'), 'age', '0', true);
    text('all that belongs to a tag', M.ownedBy(chain, 'type').map(a => a.id).join(), 'mood,age');
    text('… goes with it', listOf(M.removeWithOwned(chain, 'type')).map(a => a.id).join(), 'sick,iron');
    const nerve = find(chain, 'type').diagram.states[1].id, asked = M.deletionOf(chain, 'type', [nerve], t => t);
    text('the dialog names what belongs to the attribute', `${asked.owned.map(a => a.id)}/${asked.within.map(a => a.id)}`, 'mood/age');
    text('… and it goes', listOf(M.deleteElements(chain, 'type', [nerve])).map(a => a.id).join(), 'type,sick,iron');
    const kept = M.deleteElements(chain, 'type', [nerve], 'keep');
    text('… or stays with its owner', `${find(kept, 'mood').parentAttributeId}/${find(kept, 'age').parentAttributeId}`, 'undefined/mood');

    // Where arrows are drawn: every arrow starts and ends on the edge of its box, two between the
    // same states are apart, and no label lies over a state when there is room
    const S4 = [['a', 0, 0], ['b', 400, 0], ['c', 200, 0], ['d', 200, 300]].map(([id, x, y]) => ({ id, x, y }));
    const arrow = (id, from, ...to) => ({ id, from, check: { kind: 'always' }, exits: to.map((t, i) => ({ id: `${id}${i}`, to: t })) });
    const drawn = M.arrowShapes({ states: S4, groups: [], arrows: [arrow('1', 'a', 'b'), arrow('2', 'a', 'd'), arrow('3', 'd', 'a'), arrow('4', 'd', 'b', 'c'), arrow('5', 'c', 'c'), arrow('6', 'c', 'c')] }, new Map([1, 2, 3, 4, 5, 6].map(i => [String(i), 'age > 80'])));
    const boxOf = id => S4.find(s => s.id === id), W = 150, H = 40;
    const onEdge = (p, b) => p.x >= b.x - 0.1 && p.x <= b.x + W + 0.1 && p.y >= b.y - 0.1 && p.y <= b.y + H + 0.1 && Math.min(Math.abs(p.x - b.x), Math.abs(p.x - b.x - W), Math.abs(p.y - b.y), Math.abs(p.y - b.y - H)) < 0.2;
    text('every arrow is drawn', drawn.length, 6);
    for (const s of drawn) {
      check(`E arrow ${s.arrow.id} starts at the edge of its state`, onEdge(s.start, boxOf(s.arrow.from)), JSON.stringify(s.start));
      s.ways.forEach((w, i) => check(`E arrow ${s.arrow.id} ends at the edge of its state`, onEdge(w.end, boxOf(s.arrow.exits[i].to)), JSON.stringify(w.end)));
      check(`E the label of arrow ${s.arrow.id} is not over a state`, !S4.some(b => s.label.x + 25 > b.x && s.label.x - 25 < b.x + W && s.label.y + 7 > b.y && s.label.y - 7 < b.y + H), JSON.stringify(s.label));
      check(`E a diamond only with several exits (arrow ${s.arrow.id})`, !!s.diamond === s.arrow.exits.length > 1);
    }
    const middle = p => { const [ax, ay, cx, cy, bx, by] = p.match(/-?[\d.]+/g).map(Number); return [(ax + 2 * cx + bx) / 4, (ay + 2 * cy + by) / 4]; };
    const [mx, my] = middle(drawn[0].ways[0].path);
    check('E an arrow goes around a state in its way', !(mx > 200 && mx < 350 && my > 0 && my < 40), `${mx},${my}`);
    const [p, q] = [middle(drawn[1].ways[0].path), middle(drawn[2].ways[0].path)];
    check('E there and back are apart', Math.hypot(p[0] - q[0], p[1] - q[1]) > 20, `${p} ${q}`);
    const near2 = M.arrowShapes({ states: [{ id: 'a', x: 0, y: 200 }, { id: 'b', x: 400, y: 0 }], groups: [{ id: 'g', name: 'g', x: -50, y: 150, w: 260, h: 150 }], arrows: [arrow('1', 'g', 'b'), arrow('2', 'a', 'b')] }, new Map([['1', 'no condition yet'], ['2', 'age > 80']]));
    const points = pathOf => { const [ax, ay, cx, cy, bx, by] = pathOf.match(/-?[\d.]+/g).map(Number); return Array.from({ length: 60 }, (_, i) => { const t = i / 59, u = 1 - t; return [u * u * ax + 2 * u * t * cx + t * t * bx, u * u * ay + 2 * u * t * cy + t * t * by]; }); };
    check('E a label is not crossed by another arrow', !points(near2[1].ways[0].path).some(([x, y]) => Math.abs(x - near2[0].label.x) < 50 && Math.abs(y - near2[0].label.y) < 7), JSON.stringify(near2.map(s => s.label)));
    const past = M.arrowShapes({ states: [{ id: 'a', x: 0, y: 200 }, { id: 'b', x: 500, y: 150 }, { id: 'c', x: 500, y: 250 }, { id: 'e', x: 800, y: 200 }], groups: [], arrows: [arrow('1', 'e', 'a'), arrow('2', 'a', 'b', 'c')] }, new Map());
    check('E an arrow goes around the diamond of another', points(past[0].ways[0].path).every(([x, y]) => Math.hypot(x - past[1].diamond.x, y - past[1].diamond.y) > 9), JSON.stringify(past[1].diamond));
    check('E two arrows to itself differ', drawn[4].ways[0].path !== drawn[5].ways[0].path);
    const self = M.arrowShapes({ states: [{ id: 'a', x: 0, y: 200 }, { id: 'b', x: 400, y: 0 }], groups: [], arrows: [arrow('1', 'a', 'b'), arrow('2', 'a', 'a')] }, new Map());
    check('E an arrow to itself keeps off the corner another one leaves from', !(self[1].start.x > 75 && self[1].start.y < 220) && Math.hypot(self[0].order.x - self[1].order.x, self[0].order.y - self[1].order.y) > 16, JSON.stringify([self[0].start, self[1].start]));
  }
  if (sections.includes('I')) for (const agents of [false, true]) {
    const on = agents ? 'agents only' : 'cells', nodesKey = agents ? 'agentGraphNodes' : 'graphNodes';
    const empty = startModel(agents), event = agents ? 'agentPeriodic' : 'gridPeriodic';
    const season = attribute('season', 'tag', { tagOptions: ['wet', 'dry'], isModelAttribute: true });
    let m = M.addDiagram({ ...empty, attributes: [...empty.attributes, season], centerBased: { maxBondsPerAgent: 6, maxBonds: 6 }, indicators: [{ id: 'many', name: 'many', dataType: 'integer', watched: true, ...(agents ? { kind: 'graph', graphMetric: 'degreeHistogram' } : { kind: 'linked', linkedAttributeId: 'type', linkedAggregation: 'frequency' }) }] }, 'season');
    const value = agents ? '2' : 'Skin'; // bonds, or a tag's option
    const [wet, dry] = find(m, 'season').diagram.states.map(x => x.id);
    const say = x => M.machineProblems(x, 'season').map(p => `${p.warning ? 'W' : 'E'} ${p.at ?? '-'} ${p.text}`);
    check(`I it is the model's, ${on}`, M.subjectOf(m, 'season') === 'model' && M.rulesOf(m, 'season') === (agents ? 'agents' : 'cells') && M.siblingsOf(m, 'season').map(a => a.id).join() === 'season' && !M.siblingsOf(m, 'type').some(a => a.id === 'season'));
    check(`I nothing runs it yet, ${on}`, say(m).some(t => t.includes('no node runs')));
    const run = M.addRunNode(m, 'season', 'step', 'r');
    const root = run[nodesKey].find(n => n.data.nodeType === event);
    check(`I its event is of every generation, ${on}`, root?.data.config.period === 1 && root.data.config.phase === 0 && M.runsOf(run, find(run, 'season')).step === 1 && !say(run).some(t => t.includes('no node runs')), JSON.stringify(say(run)));
    const slow = M.addRunNode({ ...m, [nodesKey]: [...m[nodesKey], node('ten', event, { period: 10, phase: 0 })] }, 'season', 'step', 'r');
    check(`I not under one of every tenth, ${on}`, !(slow[nodesKey === 'graphNodes' ? 'graphEdges' : 'agentGraphEdges']).some(e => e.source === 'ten') && M.runsOf(slow, find(slow, 'season')).step === 1);
    const other = M.runsOf(M.addRunNode(m, 'season', 'step', 'r'), find(m, 'season'));
    check(`I never “when divided”, ${on}`, other.divided === 0);
    if (!agents) {
      const both = { ...m, topologyMode: { gridCells: true, agents: true }, agentGraphNodes: [node('ev', 'agentPeriodic', { period: 1, phase: 0 }), node('ra', 'runStateMachine', { attributeId: 'season' })], agentGraphEdges: [{ id: 'w', source: 'ev', sourceHandle: 'output_flow_do', target: 'ra', targetHandle: 'input_flow_do' }] };
      check('I the agents\' rules can run it too', M.rulesOf(both, 'season') === 'agents' && M.runsOf(both, find(both, 'season')).step === 1);
    }
    // An arrow with a formula, and an action
    let a = M.addArrow(run, 'season', wet, dry, 'go');
    const formula = (...inputs) => M.setCheck(a, 'season', 'go', { kind: 'formula', expression: inputs[0].name, inputs });
    const wrong = (what, x, words) => check(`I ${what}, ${on}`, say(x).some(t => t.startsWith('E go') && t.includes(words)), JSON.stringify(say(x)));
    wrong('no attribute of one cell or agent', formula({ name: 'x', kind: 'attribute', attributeId: 'age' }), 'it asks about one');
    wrong('no state of one cell or agent', formula({ name: 'x', kind: 'state', attributeId: 'type', stateId: 'x' }), 'it asks about one');
    wrong('one value of an indicator has to be chosen', formula({ name: 'x', kind: 'indicator', indicatorId: 'many' }), 'choose which');
    const counted = formula({ name: 'x', kind: 'indicator', indicatorId: 'many', category: value }), late = formula({ name: 'x', kind: 'generation' });
    check(`I an indicator's value or the generation is fine, ${on}`, ![...say(counted), ...say(late)].some(t => t.startsWith('E')), JSON.stringify([say(counted), say(late)]));
    check(`I in words, ${on}`, M.inputText(m, 'season', { name: 'x', kind: 'indicator', indicatorId: 'many', category: value }) === `indicator many, how many are ${value}` && M.automaticName(m, { name: '', kind: 'generation' }, []) === 'generation');
    const graph = M.formulaAsGraph(counted, 'season', 'go', 'g');
    check(`I its formula becomes nodes, ${on}`, !graph.error && graph.nodes.some(n => n.data.nodeType === 'getIndicator' && n.data.config.category === value), JSON.stringify(graph.error));
    // What may stand in its graphs: the menu and the compiler agree
    const withAction = type => { const x = M.addGraph(a, { attributeId: 'season', elementId: wet, role: 'while' }, 'act'); return { ...x, macroDefs: x.macroDefs.map(d => (d.id === 'act' ? { ...d, nodes: [...d.nodes, node('inside', type, type === 'setAttribute' ? { attributeId: 'season' } : {})], edges: [{ id: 'q', source: d.nodes[0].id, sourceHandle: 'output_flow_do', target: 'inside', targetHandle: 'input_flow_do' }] } : d)) }; };
    for (const [type, fine] of [['getCellAttribute', false], ['updateAttribute', false], ['setAttribute', true], ['getIndicator', true], ['isInState', true], ['getModelAttribute', true], ['stopEvent', true]]) {
      const x = withAction(type);
      M.setOpenMacroScope(['root', 'diagram:season', 'act']);
      const menu = M.whyNotHere(type, x), refused = say(x).some(t => t.startsWith(`E ${wet}`) && t.includes('needs one'));
      M.setOpenMacroScope(['root']);
      check(`I ${type}: ${fine ? 'allowed' : 'refused'}, by the menu and the compiler, ${on}`, !menu === fine && !refused === fine, `${menu} / ${JSON.stringify(say(x))}`);
    }
    // Others can ask for it, and a deletion is told in the right words
    const tag = agents ? 'agent' : 'cell', life = M.addDiagram(a, 'type'), [s0, s1] = find(life, 'type').diagram.states.map(x => x.id);
    const asks = M.setCheck(M.addArrow(life, 'type', s0, s1, 'grow'), 'type', 'grow', { kind: 'formula', expression: 'x', inputs: [{ name: 'x', kind: 'state', attributeId: 'season', stateId: dry }] });
    check(`I the rule of one ${tag} can ask for the model's state`, !M.machineProblems(asks, 'type').some(p => !p.warning), JSON.stringify(M.machineProblems(asks, 'type')));
    const gone = M.deletionOf(m, 'season', [wet], t => t);
    check(`I the start moves, in words of the model, ${on}`, gone.also.some(t => t.includes('the model will start in dry')), JSON.stringify(gone.also));
  }
  return { failed, passed };
}

// ---------------------------------------------------------------------------
const result = suite(await load(), ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'], console.log);
console.log(`${result.passed} checks passed, ${result.failed.length} failed`);

const E = 'src/model/diagramEdits.ts', G = 'src/model/diagramGeometry.ts', S = 'src/model/stateMachine.ts', H = 'src/modeler/vpl/graphHistory.ts', R = 'src/model/revertEdit.ts', D = 'src/model/deletion.ts', P = 'src/modeler/vpl/compiler/machineProblems.ts', T = 'src/model/diagramText.ts', W = 'src/modeler/stateMachine/arrowShapes.ts',
  C = 'src/model/machineCopy.ts', X = 'src/model/ModelContext.tsx', K = 'src/model/attributeCascade.ts';
const breaks = (what, hits, file, from, to) => ({ what, hits, edits: [{ file, from, to }] });
const CONTROLS = [
  breaks('an arrow from a state that is gone stays', 'A a deleted state takes the arrows', S, 'arrows: d.arrows.filter(a => kept.has(a.from)).flatMap(a => {', 'arrows: d.arrows.flatMap(a => {'),
  breaks('the graphs of what is gone stay', 'B random edits', S, 'if (gone.has(def.owner.elementId)) return [];', ''),
  breaks('a lost exit leaves its wire', 'A an exit that goes', S, 'edges: def.edges.filter(e => !(ends.has(e.target) && exits.some(x => e.targetHandle.endsWith(`_${x}`)))),', 'edges: def.edges,'),
  breaks('groups do not grow', 'A a group grows', G, 'if (!need) return;', 'return;'),
  breaks('a group leaves its content behind', 'A a group moves', E, 'if (to) for (const id of [...insideOf(d, g.id),', 'if (to) for (const id of ['),
  breaks('a group can go into itself', 'A a group does not go into itself', E, 'if (target === id || (target && insideOf(out, id).has(target))) continue;', ''),
  breaks('a group leaves its comments behind', 'A a group takes the comments', E, '...insideOf(d, g.id), ...commentsIn(d, g.id)', '...insideOf(d, g.id)'),
  breaks('a group in the selection makes a colour an edit', 'A the same colour again', E, 'if (!d.states.some(s => ids.includes(s.id) && s.color !== color)) return d;', ''),
  breaks('a colour goes to every state', 'A a state has a colour', E, 'ids.includes(s.id) ? color : old', 'color'),
  breaks('any view will do', 'A only a view that paints', 'src/model/stateColors.ts', ' && m.linkedAttributeId === attr.id', ''),
  breaks('new states land on comments', 'A a new state keeps off', G, '...(d.comments ?? []),', ''),
  breaks('the last comment leaves an empty list', 'A deleted comments go', E, 'return left.length > 0 ?', 'return true ?'),
  breaks('the start of a group may be outside', 'A the start of a group', E, '!insideOf(d, g.id).has(g.initialStateId) ?', 'false ?'),
  breaks('any name goes', 'A a name that is taken', E, 'return taken.includes(text) ? ', 'return false ? '),
  breaks('a new arrow always fires', 'A a new arrow', E, "check: { kind: 'formula', expression: '', inputs: [] }, exits: [{ id: exitId", "check: { kind: 'always' }, exits: [{ id: exitId"),
  breaks('the graph of a check stays behind', 'A back to a formula', E, "macroDefs: m.macroDefs.filter(x => x !== ownedDef(m, attrId, 'check', arrowId))", 'macroDefs: m.macroDefs'),
  breaks('a second exit without its answer', 'A a second exit', E, 'exposedOutputs: [...def.exposedOutputs, exitPort(id, endOf(def))]', 'exposedOutputs: def.exposedOutputs'),
  breaks('an empty check is thrown away', 'A an empty check', E, "def?.owner && def.owner.role !== 'check' && isUntouched(def)", 'def?.owner && !def.edges.length'),
  breaks('a group does not hand on its attributes', 'A a deleted group', E, 'parentValues: [...new Set([...(a.parentValues ?? []), ...values])],', ''),
  breaks('orphans are always deleted', 'A an attribute only it had', E, "owned === 'delete' ? removeWithOwned(m, id)", 'owned ? removeWithOwned(m, id)'),
  breaks('a chosen group keeps its states ticked', 'A a group ticked', E, 'parentValues: values.filter(v => !covered(v)),', 'parentValues: values,'),
  breaks('loops of owners are offered', 'A an attribute cannot belong', E, 'if (at?.parentAttributeId === attr.id) loops.push', 'if (false) loops.push'),
  breaks('the content of a group is a formula of numbers', 'A without the diagram', S, 'const states = a.parentGroups.flatMap(g => optionsIn(d, g) ?? []).map(String);', 'const states: string[] = [];'),
  breaks('undo puts the whole old model back', 'A … and leaves what was added since', H, 'revertEdit(model, entry.after, entry.before)', 'entry.before'),
  breaks('what an edit deleted comes back at the start', 'A undo: what the edit deleted', R, 'ids.splice(before === undefined ? 0 : ids.indexOf(before) + 1, 0, id);', 'ids.splice(0, 0, id);'),
  breaks('undo keeps what the edit added', 'A undo: what the edit added', R, 'filter(id => !from!.has(id) || to!.has(id)); // what the edit added goes', 'slice();'),
  breaks('every letter is a step', 'A typing is one step', H, 'last.key === key && time - last.time < SAME_EDIT_MS', 'false'),
  breaks('quiet edits are steps', 'A a quiet edit', 'src/model/ModelContext.tsx', 'if (!action.quiet) pushModelEdit', 'pushModelEdit'),
  breaks('redo into a graph that is gone', 'A redo fills', H, 'return there ? { ...model, macroDefs: [...model.macroDefs, def] } : undefined;', 'return undefined;'),
  breaks('undo does not say where', 'A undo goes back to where', H, 'return { model: next, place: entry.place ?? here, setting: !entry.place };', "return { model: next, place: { graph: 'cells', scope: ['root'] } };"),
  breaks('settings are no step', 'A a typed number', X, 'pushModelEdit(undefined, before, after, typed', 'if (false) pushModelEdit(undefined, before, after, typed'),
  breaks('a click joins the one before it', 'A a click is a step of its own', X, '? `${action.type} ${field}` : undefined', '? `${action.type} ${field}` : action.type'),
  breaks('settings remember where the user was', 'A … and leaves later settings', X, 'pushModelEdit(undefined, before, after, typed', "pushModelEdit({ graph: 'cells', scope: ['root'] }, before, after, typed"),
  breaks('a step takes back what else changed', 'A a typed number', H, 'before: revertEdit(before, last.after, last.before)', 'before: last.before'),
  breaks('the same settings again are a step', 'A one click with two settings', X, 'if (deepEqualPlain(was, is)) return;', ''),
  breaks('the dialog forgets who names the state', 'C a state: its rules', D, 'if (then && (n !== old ||', 'if (then && ('),
  breaks('the dialog forgets Is In State', 'C an Is In State that names a group', D, "(old.data.nodeType === 'isInState' && old.data.config.stateId !== then.data.config.stateId)", 'false'),
  breaks('the dialog forgets the arrows', 'C a state: its arrows', D, 'if (!left.has(a.id)) lines.push(', 'if (false) lines.push('),
  breaks('only the first problem is found', 'D every arrow says its own', 'src/modeler/vpl/compiler/stateMachines.ts', 'const f = this.guard(attr, a.id, () => b.as({ part: \'test\', at: a.id }, () => test(a)), null);', 'const f = test(a);'),
  breaks('a loose node counts', 'D a node that is not wired', P, 'Math.max(0, ...[...main.nodes.values()].filter(n => from.includes(n.data.nodeType))', 'Math.max(0, ...[...main.nodes.values()]'),
  breaks('two branches count as two runs', 'D run in one of two', P, "const oneOf = type === 'conditional'", "const oneOf = type === 'nothing'"),
  breaks('rules of other diagrams are not looked into', 'D run by a rule', P, 'inside.includes(tag) ? 0 : within(', 'true ? 0 : within('),
  breaks('group arrows do not hide inner ones', 'D an arrow behind', P, '[...groupPath(d, s.groupId).map(g => g.id), s.id]', '[s.id]'),
  breaks('further rows of a node are not looked at', 'D … in a further row', P, "key === 'attributeId' || /^attr_\\d+$/.test(key)", "key === 'attributeId'"),
  breaks('the attribute of another agent is asked of this state', 'D … but not of another agent', P, "nodeType === 'getAgentAttribute') && !agentWired)", "nodeType === 'getAgentAttribute'))"),
  breaks('a check is said to have what the next state has', 'D a check cannot read', E, "if (owner.role !== 'check' && owner.role !== 'action') return", 'if (owner.role === \'check\') return [[0], [1], [2], [3]];\n  if (owner.role !== \'action\') return'),
  breaks('renaming an input changes parts of words', 'E renaming an input', T, 'check.expression.replace(NAME, w => (w === old ? name : w))', 'check.expression.split(old).join(name)'),
  breaks('a name the user gave is thrown away', 'E a name the user gave', T, 'old.name === automaticName(model, old, taken) ?', 'true ?'),
  breaks('a condition the user wrote is thrown away', 'E a condition the user wrote', T, 'return untouched ?', 'return true ?'),
  breaks('a group follows its content', 'E the list of states', S, 'groupPath(d, g.id).length !== depth + 1', 'groupPath(d, g.id).length === depth + 1'),
  breaks('what belongs to an owned attribute stays', 'E … goes with it', 'src/model/attributeCascade.ts', 'for (const a of ownedBy(model, id)) m = removeAttribute(m, a.id);', ''),
  breaks('arrows go through states', 'E an arrow goes around', W, '80 * hits', '0 * hits'),
  breaks('a loop is always drawn at the same corner', 'E an arrow to itself keeps off', W, '.sort((x, y) => x.cost - y.cost)', ''),
  breaks('lines go through a diamond', 'E an arrow goes around the diamond', W, '[...boxes, ...diamonds]', 'boxes'),
  breaks('a new type does not say what it lets go', 'C another type lets go', D, 'if (newType) for', 'if (false) for'),
  breaks('labels ignore the lines', 'E a label is not crossed', W, 'l.id !== id && contains(box, l.at)', 'false'),
  breaks('the copy keeps the graphs of the original', 'F it has its own graphs', C, "d.owner?.attributeId === id)", 'false)'),
  breaks('the copy asks for the states of the original', 'F a formula asks for its own state', C, 'stateId: to.element(x.attributeId, x.stateId)', 'stateId: x.stateId'),
  breaks('the rules of the copy are about the original', 'F what a rule says about the tag', C, "KEY_SPACE[k] === 'attribute'", 'false'),
  breaks('the exits of a copied check are not renamed', 'F the drawn check still leads', C, '{ ...e, targetHandle: handle(e.targetHandle) }', 'e'),
  breaks('a macro in a macro is overlooked', 'F a macro in a macro', C, 'if (inside(d).some(x => about.has(x))) about.add(d)', ''),
  breaks('a copy is no step of undo', 'F undo takes the copy back', X, 'if (source?.diagram || source?.parentAttributeId) pushModelEdit(getCurrentPlace(), before, after);', ''),
  breaks('a deleted neighborhood stays in the formula', 'G a neighborhood: the formula', X, "forgetInInputs({ ...mAfterNbr, ...nbrPatch }, 'neighborhoodId', action.id)", '{ ...mAfterNbr, ...nbrPatch }'),
  breaks('a deleted indicator stays in the formula', 'G an indicator: the formula', X, "forgetInInputs({ ...mAfterInd, ...indPatch }, 'indicatorId', action.id)", '{ ...mAfterInd, ...indPatch }'),
  breaks('a deleted attribute stays in the formula', 'G an attribute: the formula', K, "forgetInInputs(m, 'attributeId', id)", 'm'),
  breaks('a value of the old type stays', 'G another type: the formula', K, 'forgetTestValues(m, ', '((x, _id) => x)(m, '),
  breaks('the edit of a formula is not a step', 'G an indicator: undo', X, 'if (changesDiagrams(before, after)) pushModelEdit', 'if (false) pushModelEdit'),
  breaks('a macro is a step of its own', 'H one step', X, 'joinSnapshot(before, after);', 'pushModelEdit(getCurrentPlace(), before, after);'),
  breaks('a joined edit is not replayed', 'H an edit in between', H, '{ before: replay(entry.edit.before), after: replay(entry.edit.after) }', 'entry.edit'),
  breaks('there and back are one line', 'E there and back', W, 'if (bow === 0 && !alone) continue;', 'if (bow !== 0) continue;'),
  breaks('the model counts as a cell', 'I it is the model', E, "a.id === attrId && a.isModelAttribute) ? 'model'", "a.id === attrId && a.isModelAttribute) ? 'cell'"),
  breaks('a diagram of the model runs under any periodic event', 'I not under one of every tenth', E, '(!whole || Number(', '(true || Number('),
  breaks('the menu offers nodes that need one cell', 'I getCellAttribute', 'src/modeler/vpl/ownedGraph.ts', 'if (open.attr.isModelAttribute &&', 'if (false &&'),
  breaks('the menu refuses a Stop Event', 'I stopEvent', 'src/modeler/vpl/ownedGraph.ts', "&& p.category === 'flow')) return", "&& p.category === 'flow') || true) return"),
  breaks('the compiler lets in nodes that need one cell', 'I getCellAttribute', 'src/modeler/vpl/compiler/stateMachines.ts', "if (!attr.isModelAttribute) return;", 'return;'),
];
let bad = 0;
for (const c of CONTROLS) {
  let r;
  try { r = suite(await load(c.edits), [c.hits[0]], () => {}); } catch (e) { bad++; console.log(`FAIL  control: ${c.what} — ${e.message}`); continue; }
  const hit = r.failed.filter(l => l.startsWith(c.hits)).length;
  if (hit === 0 || r.passed === 0) { bad++; console.log(`FAIL  control: ${c.what} ⇒ nothing noticed it (${r.failed.length} other failures)`); }
  else console.log(`  ok  control: ${c.what} ⇒ ${hit} checks FAIL`);
}
rmSync(dir, { recursive: true, force: true });
const ok = result.failed.length === 0 && bad === 0;
console.log(ok ? `DIAGRAM EDITS ✓ — ${result.passed} checks, ${CONTROLS.length}/${CONTROLS.length} controls discriminate` : `${result.failed.length} CHECKS FAILED, ${bad} CONTROLS FAILED`);
process.exit(ok ? 0 : 1);
