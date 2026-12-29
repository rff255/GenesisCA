// WHILE THE RULES HAVE AN ERROR, THE LAST ONES WITHOUT IT RUN (src/simulator/runningModel.ts), in
// the REAL app, in a browser without a window and WITHOUT a graphics card. A new arrow has no
// condition for a moment, a formula is half typed: that must not cost the run, and nothing of the
// edited model may reach the worker, whose memory is that of the model before.
//
//   node scripts/verify-app-unfinished-rule.mjs [--run]    (--run: without the controls)
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { startApp } from './help/app.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..'), RUNNING = 'src/simulator/runningModel.ts';
/** The faults of the controls, one run for each: [file, from, to, the checks that must then fail]. */
// "An arrow in Live" is not on the first two lists: the agents' settings are read from the diagram as drawn,
// so an arrow with an error asks for nothing new, and Live keeps the old code there by itself.
const FAULTS = [
  [RUNNING, 'const held = error', "const held = error === 'never'", ['an arrow in the background', 'other edits meanwhile', 'Reset meanwhile', 'the other layer']],
  [RUNNING, 'm.topologyMode?.agents ? compileAgents(m).error', "m.topologyMode?.agents ? ''", ['an arrow in the background']],
  [RUNNING, 'if (good.current) good.current = {', 'if (!good.current) good.current = {', ['a table meanwhile']],
  [RUNNING, 'good.current?.version === modelVersion', 'good.current', ['a file with an error']],
  ['src/simulator/SimulatorView.tsx', "ruleStatus={unfinished ? 'stale' : ruleState.status}", 'ruleStatus={ruleState.status}', ['an arrow in Live', 'a question that waits']],
];

let started = Promise.resolve(); // one server after the other: each writes the lists of public/ when it starts
async function run(fault, only) {
  const server = await (started = started.then(() => createServer({
    root: ROOT, logLevel: 'error', cacheDir: join(ROOT, 'node_modules/.vite-help'), server: { port: 51841, strictPort: false, hmr: false, watch: null },
    plugins: [{ name: 'edits', enforce: 'pre', transform(code, id) {
      const file = id.split('?')[0].replaceAll('\\', '/'), put = (from, to) => { if (!code.includes(from)) throw new Error(`"${from}" is no longer in ${file}`); code = code.replace(from, to); };
      if (file.endsWith('src/model/ModelContext.tsx')) put('const getModel = useCallback(', 'Object.assign(window, { __dispatch: dispatch, __edited: () => stateRef.current.model }); const getModel = useCallback(');
      if (fault && file.endsWith(fault[0])) put(fault[1], fault[2]);
      return code;
    } }],
  })));
  await server.listen();
  const app = await startApp(server.resolvedUrls.local[0]), results = {};
  const check = async (name, f) => {
    if (only && !only.includes(name)) return;
    app.errors.length = 0;
    let bad;
    try { bad = await f(); } catch (e) { bad = String(e.message ?? e); }
    if (app.errors.length) bad = [bad, `uncaught: ${app.errors[0].slice(0, 200)}`].filter(Boolean).join('; ');
    results[name] = bad ?? '';
    if (!fault) console.log(`${bad ? '✗' : '✓'} ${name}${bad ? `: ${bad}` : ''}`);
  };

  /** One edit of the model, as from any panel; then time for everything that follows. */
  const edit = async (f, ...args) => { await app.eval(`window.__dispatch({ type: 'EDIT_MODEL', edit: m => (${f})(m, ...${JSON.stringify(args)}) })`); await app.sleep(700); };
  /** Which worker it is, and what it got since the last time. */
  const watch = () => app.eval(() => {
    if (window.__posts) return;
    window.__posts = []; window.__workers = [];
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (m, ...rest) { if (!window.__workers.includes(this)) window.__workers.push(this); if (m?.type !== 'getState') window.__posts.push(m?.type); return post.call(this, m, ...rest); };
  });
  const posts = async () => (await app.eval(() => window.__posts.splice(0))).filter(t => ['init', 'recompile', 'updateIndicators', 'updateLookupTable', 'updateModelAttrs', 'reset'].includes(t));
  const board = () => app.eval(() => new Promise((done, fail) => {
    const w = window.__simWorker, on = e => {
      if (e.data?.type !== 'state') return;
      w.removeEventListener('message', on);
      const alive = e.data.attributes.alive && new Uint8Array(e.data.attributes.alive.buffer);
      done({ worker: window.__workers.indexOf(w), generation: e.data.generation, cells: e.data.width * e.data.height, alive: alive?.reduce((n, x) => n + x, 0) });
    };
    w.addEventListener('message', on); w.postMessage({ type: 'getState' }); setTimeout(() => fail(new Error('no answer of the worker')), 5000);
  }));
  const step = async n => { await app.eval(n => window.__simWorker.postMessage({ type: 'step', count: n, activeViewer: '' }), n); await app.sleep(300); };
  const chip = () => app.eval(() => { const b = document.querySelector('[data-live-bar] button'); return `${b?.textContent ?? ''} ${b?.title ?? ''}`; });
  const banner = () => app.eval(() => document.querySelector('[class*=errorBanner]')?.textContent ?? '');
  const live = async () => { await app.mode('Live'); await app.sleep(600); };
  const wrong = list => list.filter(([ok]) => !ok).map(([, text]) => text).join('; ');

  // An arrow without a condition, on Organism.
  const arrow = `(m, on) => ({ ...m, agentAttributes: m.agentAttributes.map(a => !a.diagram ? a : { ...a, diagram: { ...a.diagram, arrows: on
    ? [...a.diagram.arrows, { id: 'new', from: a.diagram.states[0].id, check: { kind: 'formula', expression: '', inputs: [] }, exits: [{ id: 'newx', to: a.diagram.states[1].id }] }] : a.diagram.arrows.filter(x => x.id !== 'new') } }) })`;
  // Game of Life with "alive" from a formula.
  const formula = async (expression, more = {}) => {
    const m = await app.eval(async () => (await fetch('/models/Game%20Of%20Life.gcaproj')).json());
    m.graphNodes = [m.graphNodes.find(n => n.data.nodeType === 'step'),
      { id: 'f', type: 'caNode', position: { x: 0, y: 0 }, data: { nodeType: 'expression', config: { expression, visibleCount: 2 } } },
      { id: 's', type: 'caNode', position: { x: 300, y: 0 }, data: { nodeType: 'setAttribute', config: { attributeId: 'alive' } } }];
    m.graphEdges = [{ id: 'e1', source: m.graphNodes[0].id, target: 's', sourceHandle: 'output_flow_do', targetHandle: 'input_flow_do' }, { id: 'e2', source: 'f', target: 's', sourceHandle: 'output_value_result', targetHandle: 'input_value_value' }];
    delete m.simulationState; // its board has a size of its own
    return { ...m, ...more };
  };
  const type = `(m, expression, more) => ({ ...m, ...more, graphNodes: m.graphNodes.map(n => n.id === 'f' ? { ...n, data: { ...n.data, config: { ...n.data.config, expression } } } : n) })`;
  const start = async m => { await app.load(m); await app.mode('Simulator'); await app.sleep(500); await posts(); };

  await app.open().catch(() => app.open());
  await watch();

  await check('an arrow in Live', async () => {
    await start('Organism'); await live(); await step(20);
    const before = await board(); await posts();
    await edit(arrow, true);
    const [during, said, sent] = [await board(), await chip(), await posts()];
    await step(5);
    const on = await board();
    await edit(arrow, false);
    const [after, then] = [await board(), await chip()];
    return wrong([
      [before.generation === 20, `it starts at ${before.generation}`],
      [during.worker === before.worker && during.generation === 20 && sent.length === 0, `with the arrow: ${JSON.stringify(during)}, sent ${sent}`],
      [/Stale/.test(said) && /no condition/.test(said), `the chip says "${said}"`],
      [on.generation === 25, `it does not go on: ${on.generation}`],
      [after.worker === before.worker && after.generation === 25 && /Synced/.test(then), `without it: ${JSON.stringify(after)}, "${then.slice(0, 40)}"`]]);
  });
  await check('an arrow in the background', async () => {
    await start('Organism'); await step(20);
    const before = await board();
    await app.mode('Modeler'); await app.sleep(300); await posts();
    await edit(arrow, true);
    const [during, sent] = [await board(), await posts()];
    await app.mode('Simulator'); await app.sleep(300);
    const said = await banner();
    await edit(arrow, false);
    const [after, then] = [await board(), await banner()];
    return wrong([
      [during.worker === before.worker && during.generation === 20 && sent.length === 0, `with the arrow: ${JSON.stringify(during)}, sent ${sent}`],
      [/^The rules have an error/.test(said) && /no condition/.test(said), `the message is "${said}"`],
      [after.worker === before.worker && after.generation === 20 && then === '', `without it: ${JSON.stringify(after)}, message "${then}"`]]);
  });
  await check('other edits meanwhile', async () => {
    // An attribute, a mapping, an indicator, the size: the memory of the worker is that of the model before.
    await start(await formula('1 + 0')); await step(3);
    const before = await board(); await posts();
    await edit(type, '1 +');
    await edit(`m => ({ ...m, attributes: [...m.attributes.map(a => ({ ...a, name: a.name + ' 2' })), { id: 'more', name: 'more', type: 'integer', description: '', isModelAttribute: false, defaultValue: '3' }, { id: 'speed', name: 'speed', type: 'integer', description: '', isModelAttribute: true, defaultValue: '3' }] })`);
    await edit(`m => ({ ...m, mappings: [], indicators: [], properties: { ...m.properties, gridWidth: 60 } })`);
    const [during, sent, slider] = [await board(), await posts(), await app.eval(() => [...document.querySelectorAll('span,label')].some(e => e.textContent === 'speed'))];
    await edit(type, '1 - 1');
    await app.sleep(500);
    const [after, repaired] = [await board(), await posts()];
    await step(1);
    const last = await board();
    return wrong([
      [during.worker === before.worker && during.cells === before.cells && sent.length === 0 && !slider, `meanwhile: ${JSON.stringify(during)}, sent ${sent}, new slider ${slider}`],
      [after.worker === before.worker + 1 && repaired.filter(t => t === 'init').length === 1 && !repaired.includes('recompile') && after.cells === before.cells / 300 * 60, `repaired: ${JSON.stringify(after)}, sent ${repaired}`],
      [last.alive === 0, `the repaired rule does not run: ${last.alive} alive`]]);
  });
  await check('repaired without a rebuild', async () => {
    await start(await formula('1 + 0')); await step(2);
    const before = await board(); await posts();
    await edit(type, '1 +'); await edit(type, '1 + +'); await edit(type, '1 - 1');
    const [after, sent] = [await board(), await posts()];
    await step(1);
    const last = await board();
    return wrong([[after.worker === before.worker && after.generation === 2 && sent.join() === 'recompile', `${JSON.stringify(after)}, sent ${sent}`], [last.alive === 0, `${last.alive} alive`]]);
  });
  await check('Reset meanwhile', async () => {
    await start(await formula('1 + 0')); await step(4);
    const before = await board();
    await edit(type, '1 +');
    await app.eval(() => [...document.querySelectorAll('button')].find(b => /^Reset/.test(b.title) || b.textContent.trim() === 'Reset').click());
    await app.sleep(700);
    const [reset, said] = [await board(), await banner()];
    await step(1);
    const after = await board();
    return wrong([[reset.generation === 0 && reset.alive < reset.cells, `after Reset ${JSON.stringify(reset)}`], [/^The rules have an error/.test(said), `the message is "${said}"`],
      [after.alive === after.cells && before.alive === before.cells, `the last good rule does not run: ${JSON.stringify(after)}`]]);
  });
  await check('the other layer', async () => {
    // Cells with an error, while the rules of the agents become others: these must wait too.
    const both = await formula('1 + 0', { topologyMode: { gridCells: true, agents: true } });
    const flock = await app.eval(async () => (await fetch('/models/Boids%20-%20Flocking.gcaproj')).json());
    for (const key of ['agentGraphNodes', 'agentGraphEdges', 'agentAttributes', 'agentVariables', 'agentMappings', 'centerBased', 'sprites', 'macroDefs']) both[key] = flock[key];
    both.attributes = [...both.attributes, ...flock.attributes.filter(a => a.isModelAttribute)];
    await start(both); await step(2); await posts();
    await edit(type, '1 +');
    await edit(`m => ({ ...m, agentGraphNodes: m.agentGraphNodes.filter(n => n.data.nodeType === 'behaviourStep'), agentGraphEdges: [] })`);
    const [sent, said] = [await posts(), await banner()];
    await edit(type, '1 + 0');
    const after = await posts();
    return wrong([[sent.length === 0, `sent ${sent}`], [!/agents/.test(said) && /^The rules/.test(said), `the message is "${said}"`], [after.length === 1, `repaired: sent ${after}`]]);
  });
  await check('a table meanwhile', async () => {
    // What the simulator itself changes goes into the model that runs and into the edited one.
    await start('Particle Life');
    await edit(`m => ({ ...m, agentGraphNodes: [...m.agentGraphNodes, { id: 'bad', type: 'caNode', position: { x: 0, y: 0 }, data: { nodeType: 'expression', config: { expression: '1 +', visibleCount: 2 } } }, { id: 'badset', type: 'caNode', position: { x: 0, y: 0 }, data: { nodeType: 'setVelocity', config: {} } }],
      agentGraphEdges: [...m.agentGraphEdges, { id: 'be', source: 'bad', target: 'badset', sourceHandle: 'output_value_result', targetHandle: 'input_value_vx' }, { id: 'bf', source: m.agentGraphNodes.find(n => n.data.nodeType === 'behaviourStep').id, target: 'badset', sourceHandle: 'output_flow_do', targetHandle: 'input_flow_do' }] })`);
    const said = await banner(); await posts();
    const table = () => app.eval(() => JSON.stringify(window.__edited().attributes.find(a => a.type === 'lookupTable')));
    const shown = () => app.eval(() => document.querySelector('button[title="Set every cell to 0"]').parentElement.parentElement.innerHTML);
    const [was, seen] = [await table(), await shown()];
    await app.eval(() => document.querySelector('button[title="Set every cell to 0"]').click());
    await app.sleep(500);
    const [is, sees, sent] = [await table(), await shown(), await posts()];
    return wrong([[/^The rules have an error/.test(said), `the message is "${said}"`], [is !== was, 'the edited model keeps the old table'], [sees !== seen, 'the panel shows the old table'], [sent.includes('updateLookupTable'), `sent ${sent}`]]);
  });
  await check('a file with an error', async () => {
    // Nothing from before it: the file is shown with its error, and not the model before.
    await start(await formula('1 + 0'));
    const before = await board();
    await start(await formula('1 +', { properties: { ...(await formula('')).properties, gridWidth: 60, gridHeight: 60 } }));
    const [now, said] = [await board(), await banner()];
    await edit(type, '1 + 0'); await step(1);
    const after = await board();
    return wrong([[now.worker > before.worker && now.cells === 3600, JSON.stringify(now)], [said !== '' && !/^The rules have an error\. Until/.test(said), `the message is "${said}"`], [after.alive === after.cells, `repaired it does not run: ${JSON.stringify(after)}`]]);
  });
  await check('a question that waits', async () => {
    // A rebuild was asked for in Live; then an error, and the edit with it is taken back.
    await start(await formula('1 + 0')); await live(); await step(2);
    const before = await board();
    await edit(`m => ({ ...m, attributes: [...m.attributes, { id: 'more', name: 'more', type: 'integer', description: '', isModelAttribute: false, defaultValue: '3' }] })`);
    const asked = await chip();
    await edit(type, '1 +');
    const stale = await chip();
    await edit(type, '1 + 0');
    const [again, now] = [await chip(), await board()];
    return wrong([[/Rebuild needed/.test(asked), `first "${asked.slice(0, 40)}"`], [/Stale/.test(stale), `with the error "${stale.slice(0, 40)}"`], [/Rebuild needed/.test(again) && now.worker === before.worker && now.generation === 2, `then "${again.slice(0, 40)}", ${JSON.stringify(now)}`]]);
  });
  await check('Show Code and an experiment', async () => {
    // The code follows what is typed; an experiment refuses.
    await start('GoL Replicate Statistics');
    await app.click('Show Code');
    const code = () => app.eval(() => document.querySelector('pre[class*=codeBlock]').textContent);
    const was = await code();
    await edit(`m => ({ ...m, graphNodes: [...m.graphNodes, { id: 'f', type: 'caNode', position: { x: 0, y: 0 }, data: { nodeType: 'expression', config: { expression: '1 +', visibleCount: 2 } } }, { id: 's', type: 'caNode', position: { x: 0, y: 0 }, data: { nodeType: 'setAttribute', config: { attributeId: m.attributes[0].id } } }],
      graphEdges: [...m.graphEdges, { id: 'e1', source: 'f', target: 's', sourceHandle: 'output_value_result', targetHandle: 'input_value_value' }, { id: 'e2', source: m.graphNodes.find(n => n.data.nodeType === 'step').id, target: 's', sourceHandle: 'output_flow_do', targetHandle: 'input_flow_do' }] })`);
    const is = await code();
    await app.click('Hide Code');
    await app.click('Overseer Experiments');
    await app.sleep(300);
    const [text, off] = await app.eval(() => { const b = [...document.querySelectorAll('button')].find(b => /Run/.test(b.textContent) && /xperiment/.test(b.title + b.textContent)); return [document.body.innerText, b?.disabled]; });
    return wrong([[is !== was, 'the code is still that of the rule before'], [/Repair it to run an experiment/.test(text), 'the panel does not say why'], [off === true, `Run is ${off === undefined ? 'not there' : 'not off'}`]]);
  });
  await app.stop();
  await server.close();
  return results;
}

let problems = Object.values(await run(null)).filter(Boolean).length;
// Two at a time: each one is a browser and a dev server.
if (!process.argv.includes('--run')) for (let i = 0; i < FAULTS.length; i += 2) await Promise.all(FAULTS.slice(i, i + 2).map(async fault => {
  const results = await run(fault, fault[3]);
  for (const name of fault[3]) {
    if (!results[name]) problems++;
    console.log(`${results[name] ? '  ok ' : 'FAIL '} control: with "${fault[2]}", "${name}" ${results[name] ? 'fails' : 'does not notice'}`);
  }
}));
console.log(problems === 0 ? 'UNFINISHED RULES ✓' : `${problems} PROBLEM(S)`);
process.exit(problems === 0 ? 0 : 1);
