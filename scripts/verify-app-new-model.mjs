// FILE > NEW in the REAL app, in a browser without a window and WITHOUT a graphics card: the keys of
// the dialog, that each card opens as a model that nobody has changed and that is all on the screen,
// what Empty starts with, the picture of a bird, and a card that runs in an exported page. That the
// rule of a card does what the card says is held by test-archetypes.mjs.
//
//   node scripts/verify-app-new-model.mjs [--run] [--only="the keys"]    (--run: without the controls)
//
// The exported page is the one of the last `npm run build`.
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { createServer } from 'vite';
import { startApp } from './help/app.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..'), DIALOG = 'src/components/NewModelDialog.tsx', RULES = 'src/model/starterRules.ts';
/** The faults of the controls, one run for each: [file, from, to, the check that must then fail]. */
const FAULTS = [
  [DIALOG, "if (at?.closest('[data-cancel]')) return;", '', 'the keys'],
  [DIALOG, "|| at?.closest('[data-start]')) return;", ') return;', 'the keys'],
  [DIALOG, 'tabIndex={a.id === selected ? 0 : -1}', '', 'the keys'],
  [DIALOG, 'const create = () => onCreate(selected, start);', "const create = () => onCreate(selected, 'cells');", 'empty'],
  ['src/model/ModelContext.tsx', "case 'LOAD_MODEL':\n      clearHistory();", "case 'LOAD_MODEL':\n      if (action.type === 'LOAD_MODEL') clearHistory();", 'each card'],
  ['src/components/FileMenu.tsx', 'setPipeline({ open: false });', '', 'empty'],
  ['src/modeler/vpl/compiler/emptyStep.ts', 'onlyCells(model) && model.graphNodes.length === 0', 'false', 'empty'],
  ['src/simulator/SimulatorView.tsx', 'const [, setAgentCount] = useState(0);', 'const setAgentCount = (_n: number) => {};', 'empty'],
  [RULES, "const force = g.add('applyForce', [660, 0]", "const force = g.add('applyForce', [660, 2600]", 'each card'],
  [RULES, "g.add('addAgentToWorld', [890, 130]", "g.add('addAgentToWorld', [890, 0]", 'each card'],
  [RULES, 'defaultDirection: 0', 'defaultDirection: 90', 'the bird'],
];
const CARDS = ['ca2d', 'ca3d', 'particles', 'flocking', 'tissue', 'gra', 'caOnAgents'];
const LAYERS = { cells: [true, false], agents: [false, true], both: [true, true] };

let started = Promise.resolve(); // one server after the other: each writes the lists of public/ when it starts
async function run(fault, only) {
  let page = '';
  const server = await (started = started.then(() => createServer({
    root: ROOT, logLevel: 'error', cacheDir: join(ROOT, 'node_modules/.vite-help'), server: { port: 51891, strictPort: false, hmr: false, watch: null },
    plugins: [{ name: 'edits', enforce: 'pre',
      configureServer(s) { s.middlewares.use('/exported.html', (_, r) => { r.setHeader('content-type', 'text/html'); r.end(page); }); },
      transform(code, id) {
        const at = id.split('?')[0].replaceAll('\\', '/'), put = (from, to) => { if (!code.includes(from)) throw new Error(`"${from}" is no longer in ${at}`); code = code.replace(from, to); };
        code = code.replaceAll('\r\n', '\n');
        if (at.endsWith('src/model/ModelContext.tsx')) put('const getModel = useCallback(', 'Object.assign(window, { __dispatch: dispatch, __edited: () => stateRef.current.model }); const getModel = useCallback(');
        if (fault && at.endsWith(fault[0])) put(fault[1], fault[2]);
        return code;
      } }],
  })));
  await server.listen();
  const url = server.resolvedUrls.local[0], app = await startApp(url), results = {};
  const check = async (name, f) => {
    if (only && only !== name) return;
    app.errors.length = 0;
    let bad;
    try { bad = await f(); } catch (e) { bad = String(e.message ?? e).slice(0, 300); }
    if (app.errors.length) bad = [bad, `uncaught: ${app.errors[0].slice(0, 200)}`].filter(Boolean).join('; ');
    results[name] = bad ?? '';
    if (!fault) console.log(`${bad ? '✗' : '✓'} ${name}${bad ? `: ${bad}` : ''}`);
  };
  const wrong = list => list.filter(([ok]) => !ok).map(([, text]) => text).join('; ');

  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const isOpen = () => app.eval(() => !!document.querySelector('[data-testid=new-model-dialog]'));
  /** Opens the dialog, and says whether the app asked first. */
  const dialog = async () => {
    await app.click('File'); await app.click('New'); await app.sleep(150);
    const asked = await app.has('Discard unsaved changes?');
    if (asked) { await app.click('Create new'); await app.sleep(150); }
    return asked;
  };
  const create = async (id, start) => {
    const asked = await dialog();
    await app.click(`css:[data-archetype=${id}]`);
    if (start) await app.click(`css:[data-start] [value=${start}]`);
    await app.click('Create'); await app.sleep(700);
    return asked;
  };
  /** The card that is selected, what Empty starts with, and where the keys go. */
  const at = () => app.eval(() => { const e = document.activeElement; return [document.querySelector('[data-archetype][aria-checked=true]')?.dataset.archetype, document.querySelector('[data-start] :checked')?.value ?? '-', e?.dataset.archetype ?? e?.value ?? ''].map((s, i) => (i === 2 && !s ? e?.innerText : s)).join(' '); });
  const keys = async (...names) => { for (const name of names) await app.key(name); return at(); };
  const edited = () => app.eval(() => { const m = window.__edited(); return { name: m.properties.name, layers: [m.topologyMode.gridCells, m.topologyMode.agents], nodes: m.graphNodes.length + (m.agentGraphNodes ?? []).length, moved: JSON.stringify([m.graphNodes, m.agentGraphNodes].map(l => l?.map(n => [n.id, n.data.nodeType, n.position]))) }; });

  await app.open().catch(() => app.open());

  await check('the keys', async () => {
    await dialog();
    const first = await at(), tab = [await keys('Tab'), await keys('Shift+Tab')], row = await keys('ArrowRight', 'ArrowDown'), stay = await keys('ArrowDown'), last = await keys('ArrowRight', 'ArrowRight', 'ArrowRight');
    // The cards are one stop of the Tab key, then the choice, then the buttons.
    const choice = await keys('Tab'), other = await keys('ArrowRight'), back = await keys('Shift+Tab'), buttons = [await keys('Tab', 'Tab'), await keys('Tab')];
    const high = () => app.eval(() => Math.round(document.querySelector('[data-testid=new-model-dialog] > div').getBoundingClientRect().height)), high1 = await high();
    await app.click('css:[data-archetype=ca3d]'); const high2 = await high(), away = await at();
    await app.eval(() => document.querySelector('[data-cancel]').focus()); const before = await edited(); await app.key('Enter'); await app.sleep(300);
    const closed = !(await isOpen()), after = await edited();
    // In a narrow window the cards stand in two columns, and down is the next row. In a low one they scroll.
    await dialog(); await app.size(700, 560, 1);
    const narrow = await keys('ArrowDown'), low = await app.eval(() => { const r = [...document.querySelectorAll('[data-testid=new-model-dialog] button')].pop().getBoundingClientRect(); return r.bottom <= innerHeight; });
    await keys('ArrowDown', 'ArrowDown', 'ArrowRight'); const seen = await app.eval(() => { const r = document.activeElement.getBoundingClientRect(); return document.activeElement.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); });
    await app.size(1280, 800); await keys('Tab', 'ArrowDown'); await app.key('Enter'); await app.sleep(700);
    const made = await edited();
    return wrong([[first === 'ca2d - ca2d', `at first ${first}`], [same(tab, ['ca2d - Cancel', 'ca2d - ca2d']), `Tab and back: ${tab}`], [row === 'gra - gra', `right and down: ${row}`], [stay === 'gra - gra', `down again: ${stay}`], [last === 'empty cells empty', `to the end: ${last}`],
      [choice === 'empty cells cells', `Tab: ${choice}`], [other === 'empty agents agents', `right in the choice: ${other}`], [back === 'empty agents empty', `Shift+Tab: ${back}`], [same(buttons, ['empty agents Cancel', 'empty agents Create']), `two more: ${buttons}`],
      [high1 === high2 && away === 'ca3d - ca3d', `another card: ${away}, ${high1} and ${high2} px high`], [closed && same(before, after), `Enter on Cancel: closed ${closed}, ${after.name}`],
      [narrow === 'particles - particles', `narrow, down: ${narrow}`], [low, 'low: the buttons are out of the window'], [seen, 'low: the last card is out of sight'], [same(made.layers, LAYERS.agents), `Enter in the choice made ${made.layers}`]]);
  });
  /** Wires that run behind a node they do not belong to: they look as if they came from it. */
  const behind = () => app.eval(() => {
    const nodes = [...document.querySelectorAll('.react-flow__node')].map(n => ({ id: n.dataset.id, r: n.getBoundingClientRect() }));
    return [...document.querySelectorAll('.react-flow__edge')].flatMap(e => {
      const p = e.querySelector('path'), m = p.getScreenCTM(), length = p.getTotalLength(), [, from, to] = /from (\S+) to (\S+)/.exec(e.getAttribute('aria-label'));
      const points = Array.from({ length: 101 }, (_, i) => p.getPointAtLength(length * i / 100).matrixTransform(m));
      return nodes.filter(n => n.id !== from && n.id !== to && points.some(q => q.x > n.r.left + 2 && q.x < n.r.right - 2 && q.y > n.r.top + 2 && q.y < n.r.bottom - 2)).map(n => `${from} to ${to} behind ${n.id}`);
    });
  });
  await check('each card', async () => {
    const bad = [];
    await app.size(1366, 768, 1); // a small laptop
    for (const id of CARDS) {
      // An edit of the model before, which an undo must not bring back.
      await app.eval(`window.__dispatch({ type: 'EDIT_MODEL', edit: m => ({ ...m, variables: [] }) })`); await app.sleep(100);
      const edit = await create(id), now = await edited();
      const view = await app.eval(() => {
        const pane = document.querySelector('.react-flow__pane').getBoundingClientRect(), all = [...document.querySelectorAll('.react-flow__node')].map(n => n.getBoundingClientRect());
        return { nodes: all.length, out: all.filter(r => r.left < pane.left || r.right > pane.right || r.top < pane.top || r.bottom > pane.bottom).length, zoom: new DOMMatrix(getComputedStyle(document.querySelector('.react-flow__viewport')).transform).a, modeler: [...document.querySelectorAll('nav button')].find(b => /modeActive|active/i.test(b.className))?.innerText };
      });
      const lost = await behind();
      await app.eval(() => document.activeElement?.blur()); await app.key('Ctrl+z'); await app.sleep(200);
      const undone = await edited();
      await app.mode('Simulator'); await app.sleep(400); await app.steps(2); await app.mode('Live'); await app.sleep(500); await app.mode('Modeler');
      const asked = await dialog(); await app.key('Escape');
      const why = wrong([[edit, 'no question about the changes before'], [view.nodes === now.nodes && now.nodes > 3, `${view.nodes} of ${now.nodes} nodes are drawn`], [view.out === 0, `${view.out} nodes are out of the window`], [view.zoom >= 0.6, `the graph is at ${view.zoom.toFixed(2)}`], [lost.length === 0, `wires ${lost.join(', ')}`],
        [undone.moved === now.moved && undone.name === now.name, 'an undo changes it'], [!asked, 'seen in the Simulator and in Live, it counts as changed']]);
      if (why) bad.push(`${id}: ${why}`);
    }
    await app.size(1280, 800);
    return bad.join('; ');
  });
  await check('empty', async () => {
    const bad = [], found = [];
    await create('ca2d');
    for (const [start, layers] of Object.entries(LAYERS)) {
      await create('empty', start);
      const m = await edited(), tabs = await app.eval(() => [...document.querySelectorAll('[class*=graphTabs] button')].map(b => (/graphTabActive/.test(b.className) ? `[${b.innerText.trim()}]` : b.innerText.trim())).join(' '));
      // The graph of the kind that was open stays open, but not the pipeline.
      if (!same(m.layers, layers) || m.nodes || tabs !== { cells: '[Cells] Pipeline', agents: '[Agents] Pipeline', both: 'Cells [Agents] Pipeline' }[start]) bad.push(`${start}: ${m.layers}, ${m.nodes} nodes, ${tabs}`);
      const pipeline = () => app.eval(() => { [...document.querySelectorAll('[class*=graphTabs] button')].pop().click(); });
      const said = () => app.eval(() => ['noRule', 'errorBanner'].map(c => document.querySelector(`[class*=${c}]`)?.textContent ?? '').join(' | '));
      if (start === 'cells') {
        // Only cells and no rule yet: a calm word. Nodes that never run are a fault, as before.
        for (const mode of ['Simulator', 'Live']) { await app.mode(mode); await app.sleep(600); if (!/^ⓘ.*no rule yet.*Generation Step\. \| $/.test(await said())) bad.push(`${mode}, no rule: ${await said()}`); }
        await app.mode('Modeler');
        await app.eval(`window.__dispatch({ type: 'EDIT_MODEL', edit: m => ({ ...m, graphNodes: [{ id: 'x', type: 'caNode', position: { x: 0, y: 0 }, data: { nodeType: 'getGeneration', config: {} } }] }) })`);
        await app.mode('Simulator'); await app.sleep(600);
        if (!/^ \| No Generation Step/.test(await said())) bad.push(`a node without a step: ${await said()}`);
        await app.mode('Modeler'); await pipeline(); await app.sleep(300); continue;
      }
      // Agents without a rule can be painted, and they stay.
      await app.mode('Simulator'); await app.sleep(600);
      if ((await said()) !== ' | ') bad.push(`${start}: ${await said()}`);
      const box = await app.eval(() => { const r = [...document.querySelectorAll('canvas')].map(c => c.getBoundingClientRect()).sort((a, b) => b.width * b.height - a.width * a.height)[0]; return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
      const count = () => app.eval(() => +(/(\d+) agents/.exec(document.body.innerText)?.[1] ?? -1)), none = await count();
      await app.click(box); await app.sleep(500); const one = await count();
      // The number of the second stroke is there without another move of the mouse.
      await app.click({ x: box.x + 100, y: box.y }); await app.sleep(500); const some = await count();
      await app.steps(3); await app.sleep(300);
      found.push(none, one, some, await count());
      if (none !== 0 || !(one > 0) || !(some > one) || (await count()) !== some) bad.push(`${start}: agents before, after one stroke, two, and 3 generations: ${found.slice(-4)}`);
      await app.mode('Modeler'); await pipeline(); await app.sleep(300);
    }
    return bad.join('; ');
  });
  await check('the bird', async () => {
    // One bird of the card flies a given way in a small world: which turn of its picture is on the screen?
    const bad = [], { sprite, model } = await app.make(['/src/model/archetypes.ts'], cards => {
      const m = structuredClone(cards.buildArchetypeModel('flocking')), type = t => m.agentGraphNodes.find(n => n.data.nodeType === t), force = type('applyForce'), step = type('behaviourStep'), looks = [type('agentOutputMapping').id, type('setAgentSprite').id];
      m.properties.gridWidth = m.properties.gridHeight = m.centerBased.worldWidth = m.centerBased.worldHeight = 20;
      m.centerBased.seedCount = 1; m.centerBased.seedPattern = 'compact';
      const start = m.agentGraphEdges.find(e => e.source === step.id), wire = { ...start, target: force.id, targetHandle: m.agentGraphEdges.find(e => e.target === force.id && /flow/.test(e.targetHandle)).targetHandle };
      m.agentGraphNodes = [step, force, ...m.agentGraphNodes.filter(n => looks.includes(n.id))];
      m.agentGraphEdges = [wire, ...m.agentGraphEdges.filter(e => looks.includes(e.source))];
      return { sprite: m.sprites[0].dataUrl, model: m };
    });
    const { data, info: { width: W, height: H } } = await sharp(Buffer.from(sprite.split(',')[1], 'base64')).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const art = (x, y) => (x < 0 || y < 0 || x >= W || y >= H ? 0 : +(data[(Math.floor(y) * W + Math.floor(x)) * 4 + 3] > 100));
    const middle = (w, h, on) => { let n = 0, sx = 0, sy = 0; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (on(x, y)) { n++; sx += x; sy += y; } return [sx / n, sy / n, n]; };
    const [ax, ay, size] = middle(W, H, art);
    for (const [vx, vy, want] of [[1, 0, 90], [0, 1, 180], [-1, -1, 315]]) { // clockwise from up
      const force = model.agentGraphNodes.find(n => n.data.nodeType === 'applyForce').data.config;
      Object.assign(force, { _port_fx: String(vx), _port_fy: String(vy) });
      await app.load(model); await app.mode('Simulator'); await app.sleep(700); await app.steps(3); await app.sleep(300);
      const c = await app.eval(() => { const r = [...document.querySelectorAll('canvas')].map(c => c.getBoundingClientRect()).sort((a, b) => b.width * b.height - a.width * a.height)[0]; return { x: Math.round(r.x + r.width / 2) - 100, y: Math.round(r.y + r.height / 2) - 100, w: 200, h: 200 }; });
      await app.move({ x: 5, y: 500 }); await app.sleep(200);
      const { data: P, w, h } = (await app.shot(c)).nocturne, ink = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : +([0, 1, 2].some(k => Math.abs(P[(Math.floor(y) * w + Math.floor(x)) * 3 + k] - P[k]) > 60)));
      const [mx, my, drawn] = middle(w, h, ink), k = Math.sqrt(drawn / size);
      let best = [-1, 0];
      for (let d = 0; d < 360; d += 5) {
        const cos = Math.cos(d * Math.PI / 180), sin = Math.sin(d * Math.PI / 180), R = W * k * 0.75;
        let q = 0;
        for (let y = -R; y <= R; y += 2) for (let x = -R; x <= R; x += 2) q += +(ink(mx + x, my + y) === art(ax + 0.5 + (x * cos + y * sin) / k, ay + 0.5 + (y * cos - x * sin) / k));
        if (q > best[0]) best = [q, d];
      }
      if (!(drawn > 500) || Math.abs((best[1] - want + 540) % 360 - 180) > 10) bad.push(`flying to ${want}°, it points to ${best[1]}° (${drawn} pixels)`);
    }
    return bad.join('; ');
  });
  await check('an exported page', async () => {
    page = await app.make(['/src/export/exportPresentation.ts', '/src/model/archetypes.ts'], (out, cards) => out.buildPresentationHtml(cards.buildArchetypeModel('flocking')));
    await app.eval(to => { location.href = to; }, `${url}exported.html`); await app.sleep(2500);
    const generation = () => app.eval(() => +(/Gen (\d[\d,.]*)/.exec(document.body.innerText)?.[1].replace(/\D/g, '') ?? -1));
    await app.key('Escape'); await app.eval(() => [...document.querySelectorAll('button')].find(b => /^play/i.test(b.title))?.click());
    let at = -1;
    for (let i = 0; i < 60 && at < 200; i++) { await app.sleep(500); at = await generation(); }
    const text = await app.eval(() => [document.title, /(\d+) agents/.exec(document.body.innerText)?.[1], document.querySelector('[class*=error]')?.innerText ?? ''].join(' | '));
    await app.open();
    return wrong([[at >= 200, `generation ${at}`], [/Flocking.*\| 260 \| $/.test(text), text]]);
  });
  await app.stop();
  await server.close();
  return results;
}

const only = process.argv.find(a => a.startsWith('--only='))?.slice(7), chosen = only ? FAULTS.filter(f => f[3] === only) : FAULTS;
let problems = Object.values(await run(null, only)).filter(Boolean).length;
// Two at a time: each one is a browser.
const left = process.argv.includes('--run') ? [] : [...chosen];
await Promise.all([0, 1].map(async () => {
  while (left.length) {
    const fault = left.shift(), found = (await run(fault, fault[3]))[fault[3]];
    if (!found) problems++;
    console.log(`${found ? '  ok ' : 'FAIL '} control: with "${fault[2].slice(0, 70)}", "${fault[3]}" ${found ? `fails: ${found.slice(0, 160)}` : 'does not notice'}`);
  }
}));
console.log(problems === 0 ? 'FILE > NEW IN THE APP ✓' : `${problems} PROBLEM(S)`);
process.exit(problems === 0 ? 0 : 1);
