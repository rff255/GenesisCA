// THE PIPELINE TAB (src/modeler/pipeline/) in the REAL app, in a browser without a window and WITHOUT
// a graphics card: that nothing typed or dropped there reaches the graph below it, where its links
// go, that it follows an edit, and that it fits a narrow page. What it says about a model is held
// by test-generation-pipeline.mjs.
//
//   node scripts/verify-app-pipeline.mjs [--run] [--only="the links"]    (--run: without the controls)
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { startApp } from './help/app.mjs';
import { panel } from './help/panels.mjs';
import { attribute, graph, macro, machine, modelOf, STEP } from './search-models.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..'), EDITOR = 'src/modeler/vpl/GraphEditor.tsx', VIEW = 'src/modeler/pipeline/PipelineView.tsx', LINK = 'src/modeler/panels/RuleLink.tsx';
/** The faults of the controls, one run for each: [file, from, to, the checks that must then fail]. */
const FAULTS = [
  [EDITOR, 'pipelineOpen() || !!diagramOfScope', '!!diagramOfScope', ['the graph below']],
  [EDITOR, 'deleteKeyCode={openDiagramId || inPipeline ? null', 'deleteKeyCode={openDiagramId ? null', ['the graph below']],
  ['src/modeler/stateMachine/StateDiagramCanvas.tsx', 'if (pipelineOpen()) return;', '', ['the diagram below']],
  [EDITOR, 'if (!to.setting) setPipeline({ open: false });', '', ['the graph below']],
  [LINK, 'rulesOf(model, diagram) : rules ??', 'rulesOf(model, diagram) :', ['the links']],
  [LINK, "seedPattern: 'agents.start'", "seedPattern: 'agents.physics'", ['the ways']],
  [EDITOR, 'if (currentScopeRef.current.length > 1) changeScope', 'if (false) changeScope', ['the tabs']],
  ['src/modeler/ModelerView.tsx', 'activeRightPanel = inPipeline ? null :', 'activeRightPanel =', ['the tabs']],
  [VIEW, 'pipelineParts(phases, step)', 'pipelineParts(phases)', ['an edit']],
  ['src/modeler/pipeline/Pipeline.module.css', '@container (max-width: 860px)', '@container (max-width: 1px)', ['narrow']],
];

// --- the models ----------------------------------------------------------------------
const place = g => { g.nodes.forEach((n, i) => { n.position = { x: 260 * (i % 4), y: 240 * Math.floor(i / 4) }; }); return g; };
const AGENTS = { enabled: true, maxAgents: 60, maxBonds: 4, seedCount: 24, seedPattern: 'compact', defaultRadius: 0.5, momentum: 0.9, choices: {} };
/** Cells whose step stands in a macro; agents that run a diagram, push each other and can divide. */
function both() {
  const a = place((g => {
    const step = g.node(STEP), run = g.node('runStateMachine', { attributeId: 'state' }), push = g.node('applyForce', { _port_fx: '1' });
    g.wire('flow', [step, 'do'], run, 'do'); g.wire('flow', [run, 'next'], push, 'do');
    return g;
  })(graph('a')));
  const inner = macro('inner', g => { const s = g.node('step'), set = g.node('setAttribute', { attributeId: 'a', _port_value: '1' }); g.wire('flow', [s, 'do'], set, 'do'); return set; });
  const m = machine({ inputs: [] });
  return modelOf(() => {}, {
    ...m, macroDefs: [inner], topologyMode: { gridCells: true, agents: true }, attributes: [attribute('a', 'integer')], centerBased: AGENTS,
    graphNodes: place((g => { g.node('macro', { macroDefId: 'inner' }); return g; })(graph('c'))).nodes, agentGraphNodes: a.nodes, agentGraphEdges: a.edges,
  });
}

let started = Promise.resolve(); // one server after the other: each writes the lists of public/ when it starts
async function run(fault, only) {
  const server = await (started = started.then(() => createServer({
    root: ROOT, logLevel: 'error', cacheDir: join(ROOT, 'node_modules/.vite-help'), server: { port: 51881, strictPort: false, hmr: false, watch: null },
    plugins: [{ name: 'edits', enforce: 'pre', transform(code, id) {
      const at = id.split('?')[0].replaceAll('\\', '/'), put = (from, to) => { if (!code.includes(from)) throw new Error(`"${from}" is no longer in ${at}`); code = code.replace(from, to); };
      if (at.endsWith('src/model/ModelContext.tsx')) put('const getModel = useCallback(', 'Object.assign(window, { __dispatch: dispatch, __edited: () => stateRef.current.model }); const getModel = useCallback(');
      if (fault && at.endsWith(fault[0])) put(fault[1], fault[2]);
      return code;
    } }],
  })));
  await server.listen();
  const app = await startApp(server.resolvedUrls.local[0]), results = {};
  const check = async (name, f) => {
    if (only && !only.includes(name)) return;
    app.errors.length = 0;
    let bad;
    try { bad = await f(); } catch (e) { bad = String(e.message ?? e).slice(0, 300); }
    if (app.errors.length) bad = [bad, `uncaught: ${app.errors[0].slice(0, 200)}`].filter(Boolean).join('; ');
    results[name] = bad ?? '';
    if (!fault) console.log(`${bad ? '✗' : '✓'} ${name}${bad ? `: ${bad}` : ''}`);
  };
  const wrong = list => list.filter(([ok]) => !ok).map(([, text]) => text).join('; ');

  const edit = async (f, ...args) => { await app.eval(`window.__dispatch({ type: 'EDIT_MODEL', edit: m => (${f})(m, ...${JSON.stringify(args)}) })`); await app.sleep(400); };
  const text = css => app.eval(css => document.querySelector(css)?.innerText.replace(/\s+/g, ' ') ?? '', css);
  /** Where one is: "Cells rules inner". */
  const path = () => app.eval(() => [...document.querySelectorAll('[class*=breadcrumbItem]')].map(e => e.innerText).join(' '));
  const asks = () => app.eval(() => [...document.querySelectorAll('[role=dialog]')].some(d => /Delete/.test(d.innerText)));
  const step = id => `[data-pipeline] [data-step="${id}"]`;
  /** A button inside something, by how its text begins. */
  const press = async (css, begins) => {
    await app.eval((css, t) => { const b = [...document.querySelectorAll(`${css} button`)].find(b => b.textContent.replace(/^[▸▾\s]+/, '').startsWith(t)); if (!b) throw new Error(`no "${t}" in ${css}`); b.click(); }, css, begins);
    await app.sleep(350);
  };
  const tab = async name => { await press('[class*=graphTabs]', name); };
  const tabs = () => app.eval(() => [...document.querySelectorAll('[class*=graphTabs] button')].map(b => (/graphTabActive/.test(b.className) ? `[${b.innerText.trim()}]` : b.innerText.trim())).join(' '));
  const open = id => app.eval(css => document.querySelector(`${css} button`).click(), step(id)).then(() => app.sleep(200));
  const inPipeline = () => app.eval(() => !!document.querySelector('[data-pipeline]'));
  const selected = () => app.eval(() => [...document.querySelectorAll('.react-flow__node.selected')].map(n => n.dataset.id).join());
  const rules = () => app.eval(() => { const { graphNodes, graphEdges, agentGraphNodes, agentGraphEdges, macroDefs, agentAttributes } = window.__edited(); return JSON.stringify([graphNodes, graphEdges, agentGraphNodes, agentGraphEdges, macroDefs, agentAttributes].map(l => l.map(x => ({ ...x, measured: 0, selected: 0 }))), (_, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v)); });
  const blur = () => app.eval(() => document.activeElement?.blur());
  /** From inside a macro or a diagram, where the tabs are not. */
  const fromDiagnostics = async () => { await panel(app, 'Properties'); await app.click('Diagnostics', { root: 'css:[role=tablist]' }); await app.sleep(200); await press('[data-section=pipeline]', 'Open the pipeline'); };
  const load = async m => { await app.load(m); await app.mode('Modeler'); if (await inPipeline()) await tab('Agents').catch(() => tab('Cells')); };

  await app.open().catch(() => app.open());

  await check('the graph below', async () => {
    // A node is selected and copied, then the pipeline covers it: no key and no drop may reach it.
    await load(both());
    await tab('Pipeline'); await press(step('agent.yours'), 'Apply Force'); // selects the node, and leaves the pipeline
    const [node, away] = [await selected(), !(await inPipeline())];
    await blur(); await app.key('Ctrl+c');
    await tab('Pipeline'); await blur();
    const was = await rules(), found = [];
    for (const key of ['Delete', 'Backspace', 'Ctrl+v', 'Ctrl+d', 'Ctrl+x', 'o', ' ', 'i']) { await app.key(key); await app.sleep(150); if ((await rules()) !== was) { found.push(key); await app.key('Ctrl+z'); await app.sleep(300); } }
    await app.eval(() => {
      const at = document.elementFromPoint(innerWidth * 0.6, innerHeight * 0.6);
      for (const [mime, what] of [['application/genesisca-palette', { nodeType: 'killAgent' }], ['application/genesisca-model-element', { kind: 'attribute', id: 'n', isAgentAttribute: true }]]) {
        const data = new DataTransfer(); data.setData(mime, JSON.stringify(what));
        for (const type of ['dragover', 'drop']) at.dispatchEvent(new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true, clientX: innerWidth * 0.6, clientY: innerHeight * 0.6 }));
      }
      at.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: innerWidth * 0.6, clientY: innerHeight * 0.6 }));
    });
    await app.sleep(300);
    const dropped = (await rules()) !== was, menu = await app.has('Search nodes...');
    await tab('Agents');
    const same = await selected(); await blur(); await app.key('Delete'); await app.sleep(300);
    const deleted = (await rules()) !== was;
    // An undo of a rule goes to that rule.
    await tab('Pipeline'); await blur(); await app.key('Ctrl+z'); await app.sleep(300);
    const shown = [await rules() === was, await inPipeline()];
    return wrong([[shown[0] && !shown[1], `undo from the pipeline: taken back ${shown[0]}, still covered ${shown[1]}`], [node === 'a2' && away, `the link selects "${node}"`], [found.length === 0, `a key reaches the graph: ${found.join(' ')}`], [!dropped, 'something was dropped on the graph'], [!menu, 'its menu opens'], [same === 'a2', `selected afterwards: "${same}"`], [deleted, 'Delete does nothing in the graph any more']]);
  });
  await check('the diagram below', async () => {
    await load(both());
    await tab('Pipeline'); await press(step('agent.behaviour'), '◉');
    const crumbs = await path(), closed = !(await inPipeline());
    await blur(); await app.key('Ctrl+a');
    const was = await rules();
    await fromDiagnostics();
    const covered = await inPipeline();
    await blur(); await app.key('Delete'); await app.sleep(300);
    const same = (await rules()) === was && !(await asks());
    await tab('Agents'); await blur(); await app.key('Delete'); await app.sleep(300);
    return wrong([[/state/.test(crumbs) && closed, `the link: "${crumbs}", pipeline closed ${closed}`], [covered, 'Diagnostics does not open it'], [same, 'Delete reaches the diagram'], [await asks(), 'Delete does nothing in the diagram any more']]);
  });
  await check('the links', async () => {
    // To the event of the cells, inside a macro; to a reason in the rules; and from Diagnostics back.
    await load(both()); await tab('Pipeline');
    await press(step('cell.step'), 'Open');
    const [node, crumb, gone] = [await selected(), await path(), !(await inPipeline())];
    await press('[class*=breadcrumb]', 'Root');
    const top = await tabs();
    await fromDiagnostics();
    return wrong([[node === 'inner2' && /inner/.test(crumb) && gone && /\[Cells\]/.test(top), `Open goes to "${node}" in "${crumb}" of ${top}`], [await inPipeline(), 'Diagnostics does not open it']]);
  });
  await check('the ways', async () => {
    // Whatever a step says that it needs: the link beside it shows that very thing.
    const bare = { ...both(), agentGraphNodes: [], agentGraphEdges: [], graphNodes: [], macroDefs: [], centerBased: { ...AGENTS, seedPattern: 'none' } }, bad = [];
    for (const model of [bare, { ...bare, properties: { ...bare.properties, updateMode: 'asynchronous' }, centerBased: { ...AGENTS, maxBonds: 0, chargeStrength: 0, repulsionStiffness: 0, choices: { motion: 'static', bonds: true, charge: true, springs: true, collision: 'soft' } } }]) {
      await load(model); await tab('Pipeline');
      if (!(await app.eval(() => document.querySelector('[data-unused] button').getAttribute('aria-expanded') === 'true'))) await press('[data-unused]', 'Not used');
      for (const id of await app.eval(() => [...document.querySelectorAll('[data-off]')].map(e => e.dataset.off))) {
        for (const label of await app.eval(id => [...document.querySelectorAll(`[data-off="${id}"] button`)].map(b => b.innerText.trim()), id)) {
          if (!(await inPipeline())) await tab('Pipeline');
          await blur();
          await press(`[data-off="${id}"]`, label);
          const [now, focus, open] = [await tabs(), await app.eval(() => document.activeElement?.closest('[data-setting]')?.dataset.setting ?? ''), await app.eval(() => document.querySelector('[class*=panelHeader], [class*=leftPanel]')?.innerText.slice(0, 40).replace(/\s+/g, ' ') ?? '')];
          const rulesOf = /^Open the rules of the (cells|agents)/.exec(label)?.[1];
          const ok = rulesOf ? now.toLowerCase().includes(`[${rulesOf}]`) : focus !== '' || /Mappings|Indicators/i.test(label);
          if (!ok) bad.push(`${id} "${label}": ${now}, "${focus}", "${open}"`);
        }
        if (await app.eval(id => document.querySelectorAll(`[data-off="${id}"] button`).length, id) === 0 && (await inPipeline())) bad.push(`${id} has no link`);
      }
    }
    return bad.join('; ');
  });
  await check('the tabs', async () => {
    // What was open below comes back; another graph begins at its top; the panel on the right too.
    await load(both()); await tab('Pipeline'); await press(step('cell.step'), 'Open');
    await blur(); await app.key('Ctrl+f'); await app.sleep(300);
    const explorer = () => app.eval(() => !!document.querySelector('input[placeholder*=earch]')), had = await explorer();
    const inMacro = await path(), before = await tabs();
    await fromDiagnostics();
    const [now, bar] = [await tabs(), await app.eval(() => !!document.querySelector('button[title^="Explorer"]')) || (await explorer())];
    await app.mode('Simulator'); await app.mode('Modeler');
    const stays = await inPipeline();
    await tab('Cells');
    const back = await path(), again = await explorer();
    await fromDiagnostics(); await tab('Agents');
    const other = [await tabs(), await path()];
    return wrong([[/inner/.test(inMacro) && before === '', `in the macro: "${inMacro}", tabs "${before}"`], [now === 'Cells Agents [Pipeline]', `the tabs: ${now}`], [had && !bar && again, `the panel on the right: ${had}, in the pipeline ${bar}, afterwards ${again}`], [stays, 'it is gone after a visit to the Simulator'], [/inner/.test(back), `back: "${back}"`], [other[0] === 'Cells [Agents] Pipeline' && other[1] === '', `the agents: ${other.join(', ')}`]]);
  });
  await check('an edit', async () => {
    // Seen at once. The open step stays, and says that it is not used; closed, it goes.
    await load(both()); await tab('Pipeline'); await open('agent.yours');
    await edit("m => ({ ...m, agentGraphNodes: m.agentGraphNodes.filter(n => n.id !== 'a2'), agentGraphEdges: m.agentGraphEdges.filter(e => e.target !== 'a2') })");
    const now = await text(step('agent.yours'));
    await app.key('Escape'); await app.sleep(200);
    const gone = await text(step('agent.yours')), stays = await inPipeline();
    await edit('m => ({ ...m, agentGraphNodes: [], agentGraphEdges: [] })');
    const none = await text(step('agent.behaviour'));
    // Another model: nothing is open in it.
    await open('start.room'); await app.load(both()); await app.mode('Modeler');
    const expanded = await app.eval(() => document.querySelectorAll('[data-pipeline] [aria-expanded=true]').length);
    return wrong([[/Not used now/.test(now) && /No rule uses Apply Force/.test(now), `switched off: "${now}"`], [gone === '' && stays, `closed: "${gone}", the tab ${stays}`], [/There is none yet/.test(none) && /Open the rules of the agents/.test(none), `no rule: "${none}"`], [expanded === 0, `${expanded} open in another model`]]);
  });
  await check('narrow', async () => {
    const bad = [];
    for (const model of ['Growing Graphs', both()]) {
      await load(model); await tab('Pipeline'); await press('[data-pipeline]', 'Why this order?'); await press('[data-unused]', 'Not used');
      await app.eval(() => [...document.querySelectorAll('button')].find(b => b.title === 'Close panel')?.click());
      for (const width of [420, 760, 1400]) for (const theme of ['nocturne', 'blender']) {
        await app.size(width, 800, 1);
        const [page, columns, over] = await app.eval(t => {
          document.documentElement.dataset.theme = t;
          const p = document.querySelector('[data-pipeline]'), r = p.getBoundingClientRect();
          return [Math.round(r.width), getComputedStyle(p.querySelector('[class*=parts]')).gridTemplateColumns.split(' ').length, [...(p.scrollWidth > p.clientWidth ? ['the page'] : []), ...[...p.querySelectorAll('button, p, h3, h4')].filter(e => e.getBoundingClientRect().right > r.right).map(e => e.innerText.slice(0, 20))]];
        }, theme);
        if (over.length) bad.push(`${page} px, ${theme}: ${over.slice(0, 3).join(', ')}`);
        if (columns !== (page < 860 ? 1 : 3)) bad.push(`${page} px: ${columns} parts beside each other`);
      }
      await app.size(1280, 800);
    }
    return bad.join('; ');
  });
  await app.stop();
  await server.close();
  return results;
}

const only = process.argv.find(a => a.startsWith('--only='))?.slice(7), chosen = only ? FAULTS.filter(f => f[3].includes(only)).map(f => [...f.slice(0, 3), [only]]) : FAULTS;
let problems = Object.values(await run(null, only && [only])).filter(Boolean).length;
// Two at a time: each one is a browser and a dev server.
if (!process.argv.includes('--run')) for (let i = 0; i < chosen.length; i += 2) await Promise.all(chosen.slice(i, i + 2).map(async fault => {
  const results = await run(fault, fault[3]);
  for (const name of fault[3]) {
    if (!results[name]) problems++;
    console.log(`${results[name] ? '  ok ' : 'FAIL '} control: with "${fault[2].slice(0, 70)}", "${name}" ${results[name] ? 'fails' : 'does not notice'}`);
  }
}));
console.log(problems === 0 ? 'THE PIPELINE IN THE APP ✓' : `${problems} PROBLEM(S)`);
process.exit(problems === 0 ? 0 : 1);
