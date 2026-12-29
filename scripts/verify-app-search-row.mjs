// The row "Neighbor search" in Properties, in the REAL app, in a browser without a window and
// WITHOUT a graphics card: what it says for each kind of model, and that its link shows the node,
// the state diagram or the arrow that looks the farthest. What the rules look for is held by
// verify-search-radii.mjs; the last checks turn that scan and the link wrong and must fail.
//
//   node scripts/verify-app-search-row.mjs [--run]    (--run: without the controls)
//     --pictures <folder>   also takes a picture of every row
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { startApp } from './help/app.mjs';
import { panel } from './help/panels.mjs';
import { encode } from './help/webp.mjs';
import { graph, LOOKS, machine, modelOf, NEAR, one, RUN, STEP, TWELVE, typed, use } from './search-models.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..'), pictures = process.argv.includes('--pictures') ? process.argv[process.argv.indexOf('--pictures') + 1] : null;
if (pictures) mkdirSync(pictures, { recursive: true });

/** The faults of the controls, one run for all: [file, from, to, the checks that must then fail]. */
const FAULTS = [
  ['src/modeler/panels/AgentSearchRow.tsx', '...graphs], node);', '...graphs]);', ['an old file', 'a macro', 'an action of a diagram', 'in Live']],
  ['src/modeler/panels/AgentSearchRow.tsx', 'select(diagram, [arrow], { reveal: true });', 'void select;', ['an arrow']],
  ['src/modeler/panels/AgentSearchRow.tsx', '> SLOW_NS', '> 1e30', ['a large one']],
];

async function run(broken) {
  const server = await createServer({
    root: ROOT, logLevel: 'error', cacheDir: join(ROOT, 'node_modules/.vite-help'), server: { port: 51821, strictPort: false, hmr: false, watch: null },
    plugins: broken ? [{ name: 'faults', enforce: 'pre', transform(code, id) {
      const mine = FAULTS.filter(([file]) => id.split('?')[0].replaceAll('\\', '/').endsWith(file));
      for (const [file, from, to] of mine) { if (!code.includes(from)) throw new Error(`the control no longer finds "${from}" in ${file}`); code = code.replace(from, to); }
      return mine.length ? code : null;
    } }] : [],
  });
  await server.listen();
  const app = await startApp(server.resolvedUrls.local[0]), results = {};
  const row = () => app.eval(() => {
    const label = [...document.querySelectorAll('span')].find(s => s.textContent === 'Neighbor search'), box = label?.parentElement;
    label?.scrollIntoView({ block: 'center' });
    const warning = box?.nextElementSibling;
    return box ? { says: box.lastElementChild.textContent, more: box.title, warns: warning?.textContent.startsWith('⚠ Slow') ? warning.textContent : '' } : null;
  });
  const check = async (name, model, { says, more = '', warns = '', goes, live = false }) => {
    app.errors.length = 0;
    const bad = [];
    try {
      if (live) { await app.load(model); await app.mode('Live'); await app.sleep(500); if (!(await app.has('Properties sections'))) await app.click('css:button[title^="Properties"]'); } else { await app.load(model); await panel(app, 'Properties'); }
      await app.click('Agents', { root: 'css:[role=tablist]' });
      await app.sleep(200);
      const now = await row();
      if ((now?.says ?? null) !== says) bad.push(`it says ${JSON.stringify(now?.says ?? null)}, not ${JSON.stringify(says)}`);
      if (says) for (const part of [more].flat()) if (!now?.more.includes(part)) bad.push(`its tooltip has no "${part}": ${now?.more}`);
      if ((now?.warns ?? '') !== warns) bad.push(`it warns "${now?.warns}", not "${warns}"`);
      if (pictures && !broken && now) {
        const area = await app.eval(() => { const r = [...document.querySelectorAll('span')].find(s => s.textContent === 'Neighbor search').parentElement.getBoundingClientRect(); return { x: Math.floor(r.x - 24), y: Math.floor(r.y - 60), w: Math.ceil(r.width / 4) * 4 + 48, h: 140 }; });
        const shot = (await app.shot(area)).nocturne;
        writeFileSync(join(pictures, `${name.replaceAll(' ', '-')}.webp`), await encode(shot.data, shot.w, shot.h));
      }
      if (goes) {
        await app.eval(() => [...document.querySelectorAll('span')].find(s => s.textContent === 'Neighbor search').parentElement.querySelector('button').click());
        await app.sleep(900);
        const there = await app.eval(() => {
          const node = document.querySelector('.react-flow__node.selected'), r = node?.getBoundingClientRect(), c = document.querySelector('.react-flow')?.getBoundingClientRect();
          return { selected: document.querySelectorAll('.react-flow__node.selected').length === 1 ? node.textContent : '', inView: !!r && r.left >= c.left - 1 && r.right <= c.right + 1 && r.top >= c.top - 1 && r.bottom <= c.bottom + 1, page: document.body.innerText };
        });
        if (goes.node && !(there.selected.includes(goes.node) && there.inView)) bad.push(`selected is "${there.selected.slice(0, 60)}", in view: ${there.inView}`);
        for (const word of goes.shows ?? []) if (!there.page.includes(word)) bad.push(`the page has no "${word}"`);
      }
      if (pictures && !broken && goes) { const shot = (await app.shot({ x: 0, y: 0, w: app.width, h: 800 })).nocturne; writeFileSync(join(pictures, `${name.replaceAll(' ', '-')}-link.webp`), await encode(shot.data, shot.w, shot.h)); }
    } catch (e) { bad.push(String(e.message ?? e)); }
    if (app.errors.length) bad.push(`uncaught: ${app.errors[0].slice(0, 160)}`);
    results[name] = bad.join('; ');
    if (!broken) console.log(`${bad.length ? '✗' : '✓'} ${name}${bad.length ? `: ${bad.join('; ')}` : ''}`);
  };

  await app.open().catch(() => app.open());
  const auto = m => ({ ...m, centerBased: { ...m.centerBased, searchBins: 'auto' } });
  const NODE = 'Get Nearby Agents';
  await check('an old file', 'Particle Life', { // On WebAssembly, as here; on the card that it asks for there is no warning.
    says: '16 at the start, from queryRadius ›', warns: '⚠ Slow: with 50,000 agents, each one looks at about 251 others. Show the search ›', more: ['boxes of 24', 'the size this file came with'], goes: { node: NODE } });
  await check('a new model', auto(one(() => 7)), { says: '7 from Get Nearby Agents ›', more: 'at the next Reset', goes: { node: NODE } });
  await check('nothing searches', auto(modelOf(g => g.node(STEP))), { says: null });
  await check('sensing is off', { ...one(() => 7), centerBased: { ...one(() => 7).centerBased, agentCapabilities: { motion: 'static', body: true, collision: 'off', bonds: 'off', sensing: false } } }, { says: '7 from Get Nearby Agents ›' });
  await check('calculated', auto(one(g => [g.node('getCellAttribute', { attributeId: 'n' }), 'value'])), { says: 'calculated while running, in Get Nearby Agents ›', goes: { node: NODE } });
  await check('a macro', auto(modelOf(g => use(g, [g.use([g.node(STEP), 'do'], g.near(3)), 'next'], 'looks', typed(g, 9)), { macroDefs: [LOOKS] })), { says: '9 from Get Nearby Agents › and 1 more', more: ['• 3: Get Nearby Agents', '• 9: Get Nearby Agents, in looks'], goes: { node: NODE, shows: ['looks'] } });
  await check('an arrow', auto(modelOf(RUN(STEP), machine({ inputs: [NEAR('11')] }))), { says: '11 from the arrow "a → b" ›', goes: { shows: ['The formula can be read'] } });
  await check('an action of a diagram', auto(modelOf(RUN(STEP), machine({ defs: { while: 4 }, inputs: [NEAR('2')] }))), { says: '4 from Get Nearby Agents › and 1 more', more: ['in state › a: while here'], goes: { node: NODE, shows: ['a: while here'] } });
  await check('an error in the diagram', auto(modelOf(RUN(STEP), machine({ inputs: [NEAR('11')], broken: true }))), { says: '11 from the arrow "a → b" ›' });
  const large = one(() => 40); // 10,000 agents on 200 x 200: 1,257 others each, 12.6 million looks
  Object.assign(large.properties, { gridWidth: 200, gridHeight: 200 }); large.centerBased.maxAgents = 10000;
  await check('a large one', large, { says: '40 from Get Nearby Agents ›', warns: '⚠ Slow: with 10,000 agents, each one looks at about 1,257 others. Show the search ›' });
  await check('in Live', auto(modelOf(g => use(g, [g.node(STEP), 'do'], 'looks', [g.node('getModelAttribute', { attributeId: 'far' }), 'value']), { macroDefs: [LOOKS], attributes: TWELVE })), { live: true, says: '12.5 at the start, from far ›', goes: { node: NODE, shows: ['looks'] } });
  await app.stop();
  await server.close();
  return results;
}

let problems = Object.values(await run(false)).filter(Boolean).length;
if (!process.argv.includes('--run')) {
  const results = await run(true);
  for (const [, from, , names] of FAULTS) for (const name of names) {
    if (!results[name]) problems++;
    console.log(`${results[name] ? '  ok ' : 'FAIL '} control: without "${from}", "${name}" ${results[name] ? 'fails' : 'does not notice'}`);
  }
}
console.log(problems === 0 ? 'THE ROW OF THE NEIGHBOR SEARCH ✓' : `${problems} PROBLEM(S)`);
process.exit(problems === 0 ? 0 : 1);
