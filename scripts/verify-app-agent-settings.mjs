// THE SETTINGS OF THE AGENTS THAT FOLLOW FROM THE RULES, in the REAL app, in a browser without a
// window and WITHOUT a graphics card: Properties › Agents with its links, a value fixed by hand and
// back; the question of Live and the notice of the Modeler with their causes; and boards with
// bonds that meet a model with other room for them. What the settings are is held by
// verify-agent-settings.mjs, and which numbers are shown by verify-agent-effects.mjs.
//
//   node scripts/verify-app-agent-settings.mjs [--run] [--only="the notice"]    (--run: without the controls)
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { startApp } from './help/app.mjs';
import { panel } from './help/panels.mjs';
import { graph, modelOf, STEP } from './search-models.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..'), ROWS = 'src/modeler/panels/AgentSettingRows.tsx', SIM = 'src/simulator/SimulatorView.tsx', CAUSES = 'src/simulator/rebuildCauses.ts', ENGINE = 'src/simulator/engine/agentEngine.ts';
/** The faults of the controls, one run for each: [file, from, to, the checks that must then fail]. */
const FAULTS = [
  [ROWS, 'lost.motion.length > 0', 'lost.motion.length > 99', ['fixed by hand']],
  [ROWS, '{is && !SAID_ABOVE.has(is)', '{false && is && !SAID_ABOVE.has(is)', ['a strength of 0']],
  [ROWS, '<Numbers of="agent.softCollision" />', '<Numbers of="agent.softCollision" /><Numbers of="agent.attraction" />', ['a strength of 0']],
  ['src/modeler/panels/propertiesWidgets.tsx', '[data-section="${section}"] ', '', ['a strength of 0']],
  [CAUSES, 'follows: !chosen });', 'follows: true });', ['no notice']],
  [CAUSES, "Motion becomes ${MOTION_NAME[to]}", 'It becomes ${MOTION_NAME[to]}', ['the notice', 'undo and redo', 'the question in Live']],
  [SIM, 'noticeOwed.current ??= {', 'noticeOwed.current = {', ['no notice']],
  [SIM, 'causes.length > 0 && travelsSeen !== travels', 'false', ['undo of a setting']],
  ['src/modeler/vpl/widgets/InlineWidgets.tsx', 'if (canonical !== external) props.onNumber(v);', 'props.onNumber(v);', ['undo of a setting']],
  ['src/model/ModelContext.tsx', 'if (deepEqualPlain(was, is)) return;', 'return;', ['undo of a setting', 'undo in Live']],
  [SIM, "{ status: 'rebuild', message: '', causes: causeTexts }", "{ status: 'rebuild', message: '', causes: causeTexts.slice(0, 1) }", ['the question in Live']],
  [ENGINE, 'dst as Float64Array)[i * to + k]', 'dst as Float64Array)[i * from + k]', ['a board with other room']],
  [SIM, 'if (msg.refused) setCompileError(text);', '', ['a board with other room']],
  [SIM, 'experimentToldRef.current.add(text);', '', ['a full world']],
  [SIM, 'restarted: false, setting });', 'restarted: false });', ['a full world']],
  [SIM, "else if (!msg.refused) showAgentNotice(text, 'warning', 8000);", '', ['a file and a preset', 'the saved board in Live', 'the exported page']],
  [SIM, 'versionChanged || causes.length > 0', 'causes.length > 0', ['the same file twice']],
  [SIM, 'boardNow && boardFitsModel(boardNow, model) ?', 'boardNow && !boardFitsModel(boardNow, model) ?', ['the saved board in Live', 'another size in Live']],
  [SIM, '        setSimulationState(board);', '', ['another size or boundary', 'another size in Live']],
  [SIM, 'if (leaves) {', 'if (!aside && leaves) {', ['another size or boundary']],
  [SIM, 'onlyBoardDiffers(prev, model)', 'false', ['another size in Live']],
];

// --- the models --------------------------------------------------------------------
/** What a rule does in each step, one after the other. */
const PARTS = {
  steer: { type: 'setVelocity', inputs: { vx: 0.1, vy: 0 } },
  push: { type: 'applyForce', inputs: { fx: 1, fy: 0 } },
  tie: { type: 'formBond', next: true },
};
function rules(parts) {
  const g = graph();
  let at = [g.node(STEP), 'do'];
  for (const p of parts) {
    const { type, inputs = {}, next } = PARTS[p];
    const id = g.node(type, {}, { ...inputs, ...(next && { targetAgent: [g.node('expression', { expression: '(a + 1) % 24', visibleCount: 2 }, { a: [g.node('getSelfHandle'), 'handle'] }), 'result'] }) });
    g.wire('flow', at, id, 'do');
    at = [id, 'next'];
  }
  g.nodes.forEach((n, i) => { n.position = { x: 260 * (i % 4), y: 240 * Math.floor(i / 4) }; });
  return { agentGraphNodes: g.nodes, agentGraphEdges: g.edges };
}
/** A file that an app from before could have written: its settings are those of the rules. */
const file = (parts, cfg = {}, more = {}) => modelOf(() => {}, {
  ...rules(parts), ...more,
  centerBased: { enabled: true, maxAgents: 60, maxBonds: 4, seedCount: 24, seedPattern: 'compact', defaultRadius: 0.5, momentum: 0.9, useBondingPhysics: false, searchBins: 'auto', ...cfg,
    agentCapabilities: { motion: parts.includes('push') ? 'force' : parts.includes('steer') ? 'velocity' : 'static', body: true, collision: 'off', bonds: parts.includes('tie') ? 'data' : 'off', growth: false, lifespan: false } },
});

let started = Promise.resolve(); // one server after the other: each writes the lists of public/ when it starts
async function run(fault, only) {
  let embedded = '';
  const server = await (started = started.then(() => createServer({
    root: ROOT, logLevel: 'error', cacheDir: join(ROOT, 'node_modules/.vite-help'), server: { port: 51861, strictPort: false, hmr: false, watch: null },
    plugins: [{ name: 'edits', enforce: 'pre', transformIndexHtml: { order: 'pre', handler: html => html.replace('__GENESIS_MODEL_JSON__', () => embedded || '__GENESIS_MODEL_JSON__') }, transform(code, id) {
      const at = id.split('?')[0].replaceAll('\\', '/'), put = (from, to) => { if (!code.includes(from)) throw new Error(`"${from}" is no longer in ${at}`); code = code.replace(from, to); };
      if (at.endsWith('src/model/ModelContext.tsx')) put('const getModel = useCallback(', 'Object.assign(window, { __dispatch: dispatch, __edited: () => stateRef.current.model }); const getModel = useCallback(');
      if (fault && at.endsWith(fault[0])) put(fault[1], fault[2]);
      return code;
    } }],
  })));
  await server.listen();
  const url = server.resolvedUrls.local[0], app = await startApp(url), results = {};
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

  /** One edit of the model, as from any panel. */
  const edit = async (f, ...args) => { await app.eval(`window.__dispatch({ type: 'EDIT_MODEL', edit: m => (${f})(m, ...${JSON.stringify(args)}) })`); await app.sleep(500); };
  const draw = (...parts) => edit('(m, r) => ({ ...m, ...r })', rules(parts));
  const text = css => app.eval(css => document.querySelector(css)?.innerText.replace(/\s+/g, ' ') ?? '', css);
  const says = t => app.eval(t => document.body.innerText.includes(t), t);
  const notice = () => text('[data-rebuild-notice]'), asks = () => text('[data-rebuild-causes]'), row = name => text(`[data-setting="${name}"]`);
  const chip = () => app.eval(() => { const b = document.querySelector('[data-live-bar] button'); return `${b?.textContent ?? ''} ${b?.title ?? ''}`; });
  const banner = () => text('[class*=errorBanner]');
  const button = name => app.eval(n => { const b = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === n && b.offsetParent); if (!b) throw new Error(`no button "${n}"`); b.click(); }, name).then(() => app.sleep(400));
  const choose = async (name, value) => {
    await app.eval((n, v) => { const s = document.querySelector(`select[aria-label="${n}"]`); s.value = v; s.dispatchEvent(new Event('change', { bubbles: true })); }, name, value);
    await app.sleep(400);
  };
  const agentsTab = async () => { await panel(app, 'Properties'); await app.click('Agents', { root: 'css:[role=tablist]' }); await app.sleep(200); };
  /** The agents and their bonds, and whether it is still the same worker. */
  const board = () => app.eval(() => new Promise((done, fail) => {
    const w = window.__simWorker, on = e => {
      if (e.data?.type !== 'state') return;
      w.removeEventListener('message', on);
      const a = e.data.agents;
      window.__board = e.data;
      if (!w.number) w.number = window.__workers = (window.__workers ?? 0) + 1;
      done({ worker: w.number, generation: e.data.generation, agents: a.liveCount, bonds: new Int32Array(a.bondCount).reduce((x, y) => x + y, 0) / 2, partners: [...new Int32Array(a.bondPartner)].filter(p => p >= 0).reduce((x, y) => x + y, 0) });
    };
    w.addEventListener('message', on); w.postMessage({ type: 'getState' }); setTimeout(() => fail(new Error('no answer of the worker')), 5000);
  }));
  const step = async n => { await app.eval(n => window.__simWorker.postMessage({ type: 'step', count: n, activeViewer: '' }), n); await app.sleep(300); };
  /** The board of now, as it is in a file. */
  const saved = async () => { await board(); return app.make(['/src/model/fileOperations.ts'], F => F.serializeSimState(window.__board, {})); };

  await app.open().catch(() => app.open());

  await check('the reasons', async () => {
    await app.load(file(['push', 'tie'])); await agentsTab();
    const [motion, bonds, page] = [await row('motion'), await row('bonds'), await text('[data-setting="motion"]').then(() => app.eval(() => document.body.innerText))];
    await app.eval(() => [...document.querySelectorAll('[data-setting="motion"] button')].find(b => b.textContent.startsWith('Apply Force')).click());
    await app.sleep(700);
    const selected = await app.eval(() => [...document.querySelectorAll('.react-flow__node.selected')].map(n => n.textContent).join());
    return wrong([[/Automatic \(Force\)/.test(motion) && /Because of Apply Force ›/.test(motion) && !/⚠/.test(motion), `Motion: "${motion}"`], [/Because of Form Bond ›/.test(bonds), `Bonds: "${bonds}"`],
      [/Momentum/.test(page) && /Max bonds/i.test(page) === false, 'the numbers below'], [/Apply Force/.test(selected), `the link selects "${selected.slice(0, 40)}"`]]);
  });
  await check('fixed by hand', async () => {
    await app.load(file(['push', 'tie'])); await agentsTab();
    await choose('Motion', 'static'); await choose('Bonds', 'None');
    const [motion, bonds] = [await row('motion'), await row('bonds')];
    await draw();
    const same = await row('motion');
    await app.eval(() => [...document.querySelectorAll('[data-setting="motion"] button')].find(b => b.textContent === 'Use automatic').click());
    await app.sleep(300);
    const [back, choices] = [await row('motion'), await app.eval(() => JSON.stringify(window.__edited().centerBased.choices))];
    return wrong([
      [/Set by hand\. Automatic would be Force\. Use automatic/.test(motion) && /Without effect because of this: Apply Force ›/.test(motion), `Motion: "${motion}"`],
      [/Set by hand\. Automatic would be On\./.test(bonds) && /Without effect because of this: Form Bond ›/.test(bonds), `Bonds: "${bonds}"`],
      [/Set by hand, the same as automatic now\. It stays if the rules change\./.test(same) && !/⚠|would be/.test(same), `the same: "${same}"`],
      [/No rule moves the agents yet/.test(back) && choices === '{"bonds":false}', `back: "${back}", ${choices}`]]);
  });
  await check('a strength of 0', async () => {
    // Every number that can be 0 and then does nothing says so in its own row, and each number is there once.
    await app.load(file(['push', 'tie'])); await agentsTab();
    await edit('(m, c) => ({ ...m, centerBased: { ...m.centerBased, ...c } })', { repulsionStiffness: 0, adhesionStiffness: 0, interactionRange: 1, chargeStrength: 0, bondStiffness: 0, choices: { collision: 'soft', attraction: true, charge: true, springs: true } });
    const says = async () => Object.fromEntries(await Promise.all(['repulsionStiffness', 'adhesionStiffness', 'interactionRange', 'chargeStrength', 'bondStiffness'].map(async k => [k, /⚠ (.*)$/.exec(await row(k))?.[1] ?? ''])));
    const zero = await says(), twice = await app.eval(() => { const all = [...document.querySelectorAll('[data-setting]')].map(e => e.dataset.setting); return all.filter((x, i) => all.indexOf(x) !== i).join(); });
    await app.eval(css => { const i = document.querySelector(css); i.focus(); i.select(); }, '[data-setting="repulsionStiffness"] input'); await app.type('2'); await app.sleep(300);
    const raised = (await says()).repulsionStiffness;
    // A link goes to the row in its own panel, although another part of the screen has one of the same name.
    await app.eval(() => { const other = document.createElement('div'); other.dataset.setting = 'collision'; other.innerHTML = '<input id="elsewhere">'; document.body.prepend(other); });
    await choose('Collision', 'soft'); await draw('steer'); await app.sleep(300);
    await app.eval(() => [...document.querySelectorAll('[data-setting="motion"] button')].find(b => b.textContent.startsWith('Collision')).click()); await app.sleep(300);
    const focus = await app.eval(() => document.activeElement.getAttribute('aria-label') ?? document.activeElement.id);
    await app.eval(() => document.getElementById('elsewhere').parentElement.remove());
    // Without forces: springs pull nothing, but Bond by distance still makes bonds.
    await choose('Motion', 'static');
    const still = [await row('attraction'), await row('springs')];
    return wrong([
      [/^A Repulsion of 0/.test(zero.repulsionStiffness) && /^A Strength of 0 holds/.test(zero.adhesionStiffness) && /^Attraction begins/.test(zero.interactionRange) && /^A Strength of 0 pushes/.test(zero.chargeStrength) && /the bonds pull nothing/.test(zero.bondStiffness), JSON.stringify(zero)],
      [raised === '', `raised: "${raised}"`], [twice === '', `twice: ${twice}`], [focus === 'Collision', `the link goes to "${focus}"`],
      [/Without effect: Motion is set by hand to Static/.test(still[0]) && /They pull nothing: Motion is set by hand to Static/.test(still[1]) && /Bond by distance/.test(still[1]), still.join(' | ')]]);
  });
  await check('the notice', async () => {
    await app.load(file(['steer'], { momentum: 0 })); await app.mode('Simulator'); await app.sleep(300); await step(5);
    await panel(app, 'Properties'); await app.click('Setup', { root: 'css:[role=tablist]' });
    const quiet = await notice();
    await draw('steer', 'push', 'tie');
    const soon = await notice();
    await app.sleep(1300);
    const [then, now] = [await notice(), await board()];
    await button('Show in Properties ›'); await app.sleep(300);
    const [shown, after] = [await row('motion'), await notice()];
    return wrong([[quiet === '' && soon === '', `too early: "${quiet}${soon}"`], [now.generation === 0, `generation ${now.generation}`],
      [/Motion becomes Force, because of Apply Force\. Momentum is 0, so Set Velocity does nothing/.test(then) && /Agents can have bonds now, up to 4, because of Form Bond\./.test(then) && /The simulation started again\./.test(then), `it says "${then}"`],
      [/Because of Apply Force/.test(shown) && after === '', `the link shows "${shown}", then "${after}"`]]);
  });
  await check('no notice', async () => {
    // Loading, a choice in the menu, another size, and an edit that is taken back at once.
    await app.load(file(['push'])); await app.sleep(1300);
    const load = await notice();
    await agentsTab(); await choose('Motion', 'velocity'); await app.sleep(1300);
    const menu = await notice();
    await choose('Motion', ''); await app.sleep(1300);
    const automatic = await notice();
    await edit('m => ({ ...m, properties: { ...m.properties, gridWidth: 50 } })'); await app.sleep(1300);
    const size = await notice();
    await draw('push', 'tie'); await draw('push'); await app.sleep(1300);
    const back = await notice();
    return wrong([[load === '', `on load: "${load}"`], [menu + automatic === '', `the menu: "${menu}${automatic}"`], [size === '', `the size: "${size}"`], [back === '', `taken back: "${back}"`]]);
  });
  await check('undo and redo', async () => {
    // In the editor, with its keys.
    await app.load(file(['push'])); await agentsTab();
    await app.eval(() => [...document.querySelectorAll('[data-setting="motion"] button')].find(b => b.textContent.startsWith('Apply Force')).click());
    await app.sleep(500);
    await app.eval(() => document.activeElement?.blur());
    const said = [];
    for (const key of ['Delete', 'Ctrl+z', 'Ctrl+y']) { await app.key(key); await app.sleep(2000); said.push(await notice()); await app.eval(() => document.querySelector('[data-rebuild-notice] [aria-label=Close]')?.click()); }
    const [gone, back, again] = said, none = /^Motion becomes Static, as no rule moves the agents any more\./;
    return wrong([[none.test(gone), `deleted: "${gone}"`], [/^Motion becomes Force, because of Apply Force\./.test(back), `undone: "${back}"`], [none.test(again), `redone: "${again}"`]]);
  });
  await check('undo of a setting', async () => {
    // Beside a rule, with the keys of the editor. Each time: what the settings are, and what a notice says.
    await app.load(file(['push'], { momentum: 0.5 })); await agentsTab();
    const start = await app.eval(() => JSON.stringify(window.__edited().centerBased));
    const now = () => app.eval(() => { const c = window.__edited().centerBased; return [c.momentum, c.adhesionStiffness, JSON.stringify(c.choices ?? {})].join(' '); });
    const key = async k => { await app.eval(() => document.activeElement?.blur()); await app.key(k); await app.sleep(400); return now(); };
    const field = '[data-setting="momentum"] input', shown = () => app.eval(css => document.querySelector(css).value, field);
    // Into a field that shows its default and out again is no edit, and takes no redo away.
    await app.click('css:[data-setting="maxSpeed"] input'); await app.eval(() => document.activeElement.blur()); await app.sleep(200);
    const clean = await app.eval(s => JSON.stringify(window.__edited().centerBased) === s, start);
    await app.eval(css => { const i = document.querySelector(css); i.focus(); i.select(); }, field); await app.type('0.25');
    await app.sleep(1200);
    await app.click('Attraction', { root: 'css:[data-setting="attraction"]' });
    const clicked = await now();
    await draw('push', 'tie'); await app.sleep(1300);
    const steps = [await key('Ctrl+z'), await key('Ctrl+z'), await key('Ctrl+z')], first = await shown(), again = [await key('Ctrl+y'), await key('Ctrl+y')], second = await shown();
    // By hand, back to automatic, and back again: the menu is not before the user, so the notice names it.
    await app.sleep(1300); await app.eval(() => document.querySelector('[data-rebuild-notice] [aria-label=Close]')?.click());
    await choose('Motion', 'static'); await app.sleep(1300);
    const menu = await notice(), said = [];
    for (const k of ['Ctrl+z', 'Ctrl+y']) { await key(k); await app.sleep(1600); said.push(await notice()); } // the second takes the place of the first
    await app.eval(() => [...document.querySelectorAll('[data-setting="motion"] button')].find(b => b.textContent === 'Use automatic').click()); await app.sleep(300);
    const automatic = await now(), byHand = await key('Ctrl+z');
    return wrong([
      [clean, 'a click into a field edits the settings'],
      [/^0\.25 \S+ \{"attraction":true\}$/.test(clicked) && !/ 0 | {2}/.test(clicked), `attraction: ${clicked}`],
      [steps[0] === clicked && steps[1] === '0.25  {}' && steps[2] === '0.5  {}' && first === '0.5', `undone: ${steps.join(' | ')}, the field: ${first}`],
      [again[0] === '0.25  {}' && again[1] === clicked && second === '0.25', `redone: ${again.join(' | ')}, the field: ${second}`],
      [menu === '' && /^Motion becomes Force, because of /.test(said[0]) && /^Motion becomes Static, set by hand\./.test(said[1]), `notices: "${menu}", "${said.join('", "')}"`],
      [!/motion/.test(automatic) && /"motion":"static"/.test(byHand), `automatic: ${automatic}, undone: ${byHand}`]]);
  });
  await check('undo in Live', async () => {
    await app.load(file(['push'])); await agentsTab(); await app.mode('Live'); await app.sleep(600);
    if (!(await app.eval(() => !!document.querySelector('[data-setting="motion"]')))) await app.click('css:button[title^="Properties"]');
    await step(5);
    await choose('Motion', 'static');
    const [asked, during] = [await asks(), await board()];
    await app.eval(() => document.activeElement?.blur()); await app.key('Ctrl+z'); await app.sleep(500);
    const [none, synced, still] = [await asks(), await chip(), await board()];
    await app.key('Ctrl+y'); await app.sleep(500);
    const again = await asks();
    return wrong([[/^Motion becomes Static, set by hand\./.test(asked), `asked: "${asked}"`], [none === '' && /Synced/.test(synced) && still.worker === during.worker && still.generation === 5, `undone: "${none}", "${synced.slice(0, 30)}", ${JSON.stringify(still)}`], [again === asked, `redone: "${again}"`]]);
  });
  await check('the question in Live', async () => {
    await app.load(file(['steer'])); await app.mode('Live'); await app.sleep(600); await step(5);
    const before = await board();
    await draw('steer', 'push');
    const [one, during] = [await asks(), await board()];
    await draw('steer');
    const [none, synced] = [await asks(), await chip()];
    await draw('steer', 'push', 'tie');
    await edit(`m => ({ ...m, agentAttributes: [...m.agentAttributes, { id: 'heat', name: 'heat', type: 'float', description: '', isModelAttribute: false, defaultValue: '0' }], properties: { ...m.properties, gridWidth: 50 } })`);
    const several = await asks();
    await button('Later');
    const [later, title, still] = [await asks(), await chip(), await board()];
    await app.click('css:[data-live-bar] button'); await button('Apply'); await app.sleep(1800);
    const [after, end, told] = [await board(), await asks(), await notice()];
    return wrong([
      [/^Motion becomes Force, because of Apply Force\. Applying it rebuilds the world: the board goes back to a fresh seed/.test(one) && during.worker === before.worker && during.generation === 5, `one cause: "${one}", ${JSON.stringify(during)}`],
      [none === '' && /Synced/.test(synced), `taken back: "${none}", "${synced.slice(0, 30)}"`],
      [['Motion becomes Force', 'because of Form Bond', 'The size becomes 50 × 45.', 'New agent attribute: “heat”.'].every(t => several.includes(t)), `several: "${several}"`],
      [later === '' && /• Motion becomes Force/.test(title) && still.generation === 5, `Later: "${later}", "${title}"`],
      [after.generation === 0 && after.worker !== before.worker && end === '' && told === '', `applied: ${JSON.stringify(after)}, "${end}", notice "${told}"`]]);
  });
  await check('on demand', async () => {
    // What waits says when it would start the world again, and only then.
    await app.load(file(['steer'])); await app.mode('Live'); await app.sleep(600);
    await app.click('Auto', { root: 'css:[data-live-bar]' }); await app.click('css:[role=menuitemradio][title^="Edits are held"]');
    await edit("m => ({ ...m, agentGraphNodes: m.agentGraphNodes.map(n => n.data.nodeType === 'setVelocity' ? { ...n, data: { ...n.data, config: { ...n.data.config, _port_vx: '0.2' } } } : n) })");
    const [small, waits] = [await asks(), await chip()];
    await draw('steer', 'push');
    const large = await asks();
    await button('Apply');
    await app.click('On demand', { root: 'css:[data-live-bar]' }); await app.click('css:[role=menuitemradio][title^="Every graph edit"]');
    return wrong([[small === '' && /Pending/.test(waits), `a number: "${small}", "${waits.slice(0, 20)}"`], [/^Motion becomes Force/.test(large), `a rebuild: "${large}"`]]);
  });

  // --- boards ---
  const LEFT_OUT = 'The agents of the board have bonds, and this model has none, so their bonds are left out.';
  let state;
  const bonded = async () => {
    if (state) return state;
    await app.load(file(['push', 'tie'])); await app.mode('Simulator'); await app.sleep(300); await step(3);
    const was = await board();
    if (was.bonds !== 24 || was.agents !== 24) throw new Error(`the board itself: ${JSON.stringify(was)}`);
    return (state = { was, file: await saved() });
  };
  await check('a file and a preset', async () => {
    const { file: board0 } = await bonded();
    await app.load(file(['push'], {}, { simulationState: board0, presets: [{ id: 'p', name: 'Tied', state: board0 }] })); await app.sleep(800);
    const [opened, now] = [await says(LEFT_OUT), await board()];
    // Each time without what was said before.
    const silent = () => app.until(t => !document.body.innerText.includes(t), LEFT_OUT);
    await app.load(file(['push'])); await silent();
    await app.drop('board.gcastate', JSON.stringify({ ...board0, schemaVersion: 2 })); await app.sleep(600);
    await button('Replace'); await app.sleep(1500);
    const [dropped, then] = [await says(LEFT_OUT), await board()];
    await app.load(file(['push'], {}, { presets: [{ id: 'p', name: 'Tied', state: board0 }] })); await silent(); await app.sleep(500);
    const before = await says(LEFT_OUT);
    await app.eval(() => { const s = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Load' && !b.closest('nav')); if (!s) throw new Error('no preset to load'); s.click(); });
    await app.sleep(1200);
    const [preset, last] = [await says(LEFT_OUT), await board()];
    const fine = b => b.agents === 24 && b.bonds === 0;
    return wrong([[opened && fine(now), `the file: ${opened} ${JSON.stringify(now)}`], [dropped && fine(then), `the state: ${dropped} ${JSON.stringify(then)}`], [!before && preset && fine(last), `the preset: ${before} ${preset} ${JSON.stringify(last)}`]]);
  });
  await check('the same file twice', async () => {
    // Nothing differs, also not one empty list from the other: it is a new world all the same.
    const twice = file(['push']);
    await app.load(twice); await app.mode('Simulator'); await app.sleep(500); await step(7);
    const ran = await board();
    await app.load(twice); await app.sleep(800);
    const again = await board();
    return wrong([[ran.generation === 7, `after 7 steps: ${JSON.stringify(ran)}`], [again.generation === 0 && again.agents === 24, `opened again: ${JSON.stringify(again)}`]]);
  });
  await check('the saved board in Live', async () => {
    // Bonds off and on again, by the rules.
    const { was, file: board0 } = await bonded();
    await app.load(file(['push', 'tie'], {}, { simulationState: board0 })); await app.mode('Live'); await app.sleep(700);
    const start = await board();
    await draw('push');
    const off = await asks();
    await button('Apply'); await app.sleep(1000);
    const [without, told] = [await board(), await says(LEFT_OUT)];
    await draw('push', 'tie');
    const on = await asks();
    await button('Apply'); await app.sleep(1000);
    const back = await board();
    await edit('m => ({ ...m, properties: { ...m.properties, gridWidth: 50 } })');
    const size = await asks();
    return wrong([[/a fresh seed from the Init Events\. The saved board does not fit and leaves the model\. It comes back with the size 60 × 45\.$/.test(size), `another size: "${size}"`], [start.bonds === 24, `at first ${JSON.stringify(start)}`], [/^Agents have no bonds any more, as no rule needs them\..*goes back to the saved board/.test(off), `off: "${off}"`],
      [told && without.bonds === 0 && without.agents === 24, `without: ${told} ${JSON.stringify(without)}`], [/^Agents can have bonds now, up to 4, because of Form Bond\./.test(on), `on: "${on}"`], [back.bonds === 24 && back.partners === was.partners, `back: ${JSON.stringify(back)}`]]);
  });
  await check('the saved board in the background', async () => {
    const { file: board0 } = await bonded();
    await app.load(file(['push', 'tie'], {}, { simulationState: board0 })); await app.mode('Modeler'); await app.sleep(300);
    await draw('push'); await app.sleep(1500);
    const [said, now] = [await notice(), await board()];
    await edit('m => ({ ...m, centerBased: { ...m.centerBased, maxAgents: 10 } })'); await app.sleep(1500);
    const small = await notice();
    await app.mode('Simulator');
    const red = await banner();
    return wrong([[said.includes('Agents have no bonds any more') && said.includes(LEFT_OUT) && now.bonds === 0 && now.agents === 24, `it says "${said}", ${JSON.stringify(now)}`],
      [/are not loaded\. The board needs room for 24 agents, and the model has room for 10/.test(small) && /room for 24 agents/.test(red), `too small: "${small}", "${red}"`]]);
  });
  /** The number field of Properties, Setup, with the keys that a person presses. */
  const width = async (...keys) => {
    await app.eval(() => { const f = document.querySelector('[title*="along X"] input, [title*="along X"] ~ input'); if (!f) throw new Error('no field for the width'); f.focus(); f.select(); });
    for (const key of keys) { await app.key(key); await app.sleep(350); }
    await app.eval(() => document.activeElement?.blur());
  };
  const GONE = /The saved board does not fit any more and is not in the model now\. It comes back with /;
  const holds = () => app.eval(() => !!window.__edited().simulationState);
  await check('another size or boundary', async () => {
    const { was, file: board0 } = await bonded();
    await app.load(file(['push', 'tie'], {}, { simulationState: { ...board0, boundaryTreatment: 'torus' } })); await panel(app, 'Properties'); await button('Setup'); await app.sleep(1300);
    const [quiet, first] = [await notice(), await holds()];
    await width('6', '1'); await app.sleep(1300);
    const [gone, without] = [await notice(), await holds()];
    await width('6', '0'); await app.sleep(1500);
    const [back, now, there] = [await notice(), await board(), await holds()];
    await app.eval(() => document.querySelector('[data-rebuild-notice] [aria-label=Close]')?.click());
    // From 60 to 60 again, through 6 and through 61: nothing to say, and nothing lost.
    await width('6', '0'); await width('ArrowUp', 'ArrowDown'); await app.sleep(1500);
    const [passed, kept, same, end] = [await notice(), await holds(), await board(), await app.eval(() => `${window.__edited().properties.gridWidth} ${document.querySelector('[title*="along X"] input').value}`)];
    await edit("m => ({ ...m, properties: { ...m.properties, boundaryTreatment: 'constant' } })"); await app.sleep(1300);
    const edge = await notice();
    // A board saved meanwhile takes the place of the one that waits.
    await app.eval(() => new Promise(resolve => window.dispatchEvent(new CustomEvent('genesis-capture-sim-state', { detail: { resolve, include: { grid: false, controls: false } } }))));
    await edit("m => ({ ...m, properties: { ...m.properties, boundaryTreatment: 'torus' } })"); await app.sleep(1300);
    const cleared = await holds();
    const whole = b => b.bonds === 24 && b.partners === was.partners;
    return wrong([[quiet === '' && first, `at first: "${quiet}" ${first}`], [GONE.test(gone) && /the size 60 × 45\./.test(gone) && !without, `61: "${gone}" ${without}`],
      [/The saved board is back in the model\./.test(back) && there && whole(now), `60 again: "${back}" ${there} ${JSON.stringify(now)}`], [passed === '' && kept && whole(same), `through other sizes, now ${end}: "${passed}" ${kept} ${JSON.stringify(same)}`],
      [GONE.test(edge) && /the boundary Torus\./.test(edge), `the boundary: "${edge}"`], [!cleared, 'a board that was given up came back']]);
  });
  await check('another size in Live', async () => {
    const { was, file: board0 } = await bonded(), size = n => edit('(m, n) => ({ ...m, properties: { ...m.properties, gridWidth: n } })', n);
    await app.load(file(['push', 'tie'], {}, { simulationState: board0 })); await app.mode('Live'); await app.sleep(700);
    await app.click('Auto', { root: 'css:[data-live-bar]' }); await app.click('css:[role=menuitemradio][title^="Edits are held"]');
    await size(50); await button('Apply'); await app.sleep(1500);
    const [without, chip1, told] = [await holds(), await chip(), await says('is not in the model now')];
    await size(60);
    const asked = await asks();
    await button('Apply'); await app.sleep(1500);
    const [there, chip2, back] = [await holds(), await chip(), await board()];
    // The board that came back is not one that was just opened: its size does not win.
    await size(70); await button('Apply'); await app.sleep(1500); await board();
    const wide = await app.eval(() => window.__board.width);
    await app.click('On demand', { root: 'css:[data-live-bar]' }); await app.click('css:[role=menuitemradio][title^="Every graph edit"]');
    return wrong([[!without && /Synced/.test(chip1) && !told, `50: ${without}, "${chip1.slice(0, 20)}", told again ${told}`], [/goes back to the saved board\./.test(asked), `back to 60: "${asked}"`],
      [there && /Synced/.test(chip2) && back.bonds === 24 && back.partners === was.partners, `applied: ${there}, "${chip2.slice(0, 20)}", ${JSON.stringify(back)}`], [wide === 70, `then 70: ${wide}`]]);
  });
  await check('a board with other room', async () => {
    const { was, file: board0 } = await bonded();
    const at = async maxBonds => { await app.load(file(['push', 'tie'], { maxBonds }, { simulationState: board0 })); await app.mode('Simulator'); await app.sleep(900); return { ...(await board()), red: await banner() }; };
    const [more, less, few] = [await at(9), await at(2), await at(1)];
    const all = b => b.bonds === 24 && b.partners === was.partners && b.agents === 24 && b.red === '';
    return wrong([[all(more), `room for 9: ${JSON.stringify(more)}`], [all(less), `room for 2: ${JSON.stringify(less)}`], [/are not loaded\. The board has agents with 2 bonds, and the model has room for 1 at each agent\. Raise "Max bonds \/ agent"/.test(few.red), `room for 1: "${few.red}"`]]);
  });
  await check('a full world', async () => {
    const full = file(['push'], { maxAgents: 20 }), g = graph('o');
    const first = g.node('experiment'), again = g.node('loop', {}, { count: 3 }), reset = g.node('ovResetBoard'), run = g.node('ovRunGenerations', {}, { count: 2 });
    g.wire('flow', [first, 'do'], again, 'do'); g.wire('flow', [again, 'body'], reset, 'do'); g.wire('flow', [reset, 'next'], run, 'do');
    const start = () => app.eval(() => window.__simWorker.postMessage({ type: 'reset', activeViewer: '' })).then(() => app.sleep(400));
    await app.load({ ...full, overseerConfig: { enabled: true }, overseerGraphNodes: g.nodes, overseerGraphEdges: g.edges }); await app.mode('Modeler'); await start();
    const over = await notice();
    await button('Show in Properties ›'); await app.sleep(300);
    const shown = await app.has('css:[data-setting="maxAgents"]');
    await app.mode('Simulator');
    // The same text again changes nothing on the page but how long it stays.
    await app.eval(() => { window.__told = 0; const later = window.setTimeout; window.setTimeout = (f, ms, ...more) => { if (ms === 8000) window.__told++; return later(f, ms, ...more); }; });
    await start();
    const toast = await text('[data-notice-severity]');
    await app.click('Overseer Experiments'); await app.sleep(300); await button('▶ Run Experiment'); await app.sleep(1500);
    const inRuns = await app.eval(() => window.__told) - 1, ended = (await board()).generation;
    const what = 'Seed count is 24, and there is room for 20 agents. The rest is left out.';
    return wrong([[over.includes(what), `over the graph: "${over}"`], [shown, 'the link'], [toast.includes(`${what} “Max agents” is in Properties > Agents > Limits and solver.`), `in the Simulator: "${toast}"`], [inRuns === 1 && ended === 2, `an experiment tells it ${inRuns} times, generation ${ended}`]]);
  });
  await check('the exported page', async () => {
    const { file: board0 } = await bonded(), own = JSON.stringify(file(['push'], {}, { simulationState: board0 }));
    embedded = own.replaceAll('<', '\\u003c');
    await app.eval(to => { location.href = to; }, `${url}viewer.html`);
    await app.until(() => location.pathname === '/viewer.html' && !!window.__simWorker);
    await app.sleep(1500);
    const [told, now] = [await says(LEFT_OUT), await board()];
    return wrong([[told && now.agents === 24 && now.bonds === 0, `${told} ${JSON.stringify(now)}`]]);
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
console.log(problems === 0 ? 'THE SETTINGS OF THE AGENTS IN THE APP ✓' : `${problems} PROBLEM(S)`);
process.exit(problems === 0 ? 0 : 1);
