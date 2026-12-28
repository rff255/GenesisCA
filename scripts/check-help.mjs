// THE HELP SAYS WHAT THE APP SAYS — finds what the Help still names after the app changed.
//
//   npm run help:check
//
// It reads every page of src/help/topics without drawing it, and fails when
//   • a <Ui> name is in no text of the app any more (names in comments do not count),
//   • a <Node>, <Model>, <Pic> or <To> names something that does not exist, or the app links to a missing page,
//   • an example graph has a node or port that is gone (it stops while it is loaded),
//   • a picture is missing in a theme, has no text for those who cannot see it, or is on no page,
//   • the text has words the app does not use (bool, float, colour, neighbour …),
//   • a text of the APP has British spelling, or the sentence of a node has "&deg;" or a word of the code in it.
// Pictures whose files changed since they were taken are only listed: `npm run help:pictures -- --stale`
// takes them again, and leaves alone what still looks the same.
//
// Before the pages, it checks a page that is wrong in every one of these ways, and stops if it misses one.
// See docs/areas/help.md.
import { build } from 'esbuild';
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import { sourceHash } from './help/hash.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// --- the pages, as the app has them -----------------------------------------------------------
const dir = mkdtempSync(join(tmpdir(), 'gca-help-')), out = join(dir, 'help.mjs');
// What the modules ask for while they are loaded.
const el = () => new Proxy(function () {}, { get: (_t, k) => (k === Symbol.toPrimitive ? () => '' : k === 'length' ? 0 : el()), set: () => true, apply: () => el() });
for (const k of ['window', 'document', 'localStorage', 'self']) if (!(k in globalThis)) globalThis[k] = el();
globalThis.HTMLElement ??= class {};
await build({
  stdin: { contents: `
    export { GROUPS, TOPICS } from './src/help/topics/index.ts';
    export * as kit from './src/help/kit.tsx';
    export { Graph } from './src/help/Graph.tsx';
    export { PICTURES } from './src/help/pictures.gen.ts';
    export { getNodeDef, getAllNodeDefs } from './src/modeler/vpl/nodes/registry.ts';
    export { bestMatch } from './src/modeler/vpl/quickAddPick.ts';
    export { createElement } from 'react';`, resolveDir: ROOT, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'error', jsx: 'automatic',
  define: { 'import.meta.env.BASE_URL': '"/"', 'import.meta.env.DEV': 'false', 'import.meta.env.PROD': 'true', 'import.meta.env': '{}' },
  banner: { js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' },
  plugins: [{ name: 'styles', setup(b) {
    b.onLoad({ filter: /\.css$/ }, () => ({ contents: 'export default new Proxy({}, { get: (_t, k) => String(k) });', loader: 'js' }));
    b.onResolve({ filter: /\?(url|raw|worker|inline)/ }, a => ({ path: a.path, namespace: 'none' }));
    b.onLoad({ filter: /.*/, namespace: 'none' }, () => ({ contents: 'export default "";', loader: 'js' }));
  } }],
});
const { TOPICS, kit, Graph, PICTURES, getNodeDef, getAllNodeDefs, bestMatch, createElement } = await import(pathToFileURL(out).href);
rmSync(dir, { recursive: true, force: true });

// --- every text of the app, without comments ----------------------------------------------------
const said = new Set(), appLinks = [];
const ENTITY = { amp: '&', lt: '<', gt: '>', nbsp: ' ', quot: '"', apos: "'", hellip: '…', mdash: '—', ndash: '–', rarr: '→', times: '×', middot: '·' };
const tidy = t => t.replace(/&(\w+);/g, (m, n) => ENTITY[n] ?? m).replace(/\s+/g, ' ').trim();
(function read(folder) {
  for (const f of readdirSync(folder, { withFileTypes: true })) {
    const path = join(folder, f.name);
    if (f.isDirectory()) { if (path !== join(ROOT, 'src', 'help')) read(path); continue; }
    if (!/\.tsx?$/.test(f.name)) continue;
    const text = readFileSync(path, 'utf8');
    (function walk(n) {
      if (ts.isStringLiteralLike(n) || ts.isJsxText(n) || n.kind === ts.SyntaxKind.TemplateHead || n.kind === ts.SyntaxKind.TemplateMiddle || n.kind === ts.SyntaxKind.TemplateTail) {
        const t = tidy(n.text);
        if (t) said.add(t);
      }
      ts.forEachChild(n, walk);
    })(ts.createSourceFile(path, text, ts.ScriptTarget.Latest, false, f.name.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS));
    for (const m of text.matchAll(/See Help [→›] ([^.'"`]+)\./g)) appLinks.push({ file: f.name, title: m[1] });
    for (const m of text.matchAll(/(?:openHelp\(|<HelpLink topic=)['"]([\w-]+)['"](?:(?:, | at=)['"]([\w-]+)['"])?/g)) appLinks.push({ file: f.name, topic: m[1], at: m[2] });
  }
})(join(ROOT, 'src'));
/** The whole of a text, or whole words of a short one ("◉ Add Run State Machine"). */
const known = new Map();
const isSaid = name => {
  // Styles may turn the first letter into a capital one.
  if (said.has(name) || said.has(name[0].toLowerCase() + name.slice(1))) return true;
  if (!known.has(name)) {
    const words = new RegExp(`(?<![\\p{L}\\d])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\d])`, 'u');
    known.set(name, [...said].some(t => t.length <= name.length + 60 && words.test(t)));
  }
  return known.get(name);
};

// --- one page ---------------------------------------------------------------------------------
const models = new Set(readdirSync(join(ROOT, 'public/models')).filter(f => f.endsWith('.gcaproj')).map(f => f.slice(0, -8)));
const NOT_OURS = /\b(bool|floats?|colou?red?|colour\w*|neighbour\w*|behaviour\w*|grey\w*|centre\w*|analyse\w*|organis(?:e|ing)\w*)\b/i;
const places = topics => new Map(topics.map(t => [t.id, new Set(kit.partsOf(t).map(p => p.at).filter(Boolean))]));
/** Every fault of these pages, in words; also which pictures they show. */
function faultsOf(topics, all, shown = new Set()) {
  const faults = [], where = places(all);
  const goes = (topic, at) => (!where.has(topic) ? `a link to the page "${topic}", which does not exist`
    : at && !(at.startsWith('node-') ? topic === 'nodes' && getNodeDef(at.slice(5)) : where.get(topic).has(at)) ? `a link to "${at}" of the page "${topic}", which does not exist` : null);
  for (const t of topics) {
    const say = f => f && faults.push(`${t.id}: ${f}`);
    if (all.filter(o => o.id === t.id).length > 1) say('two pages have this name');
    const heads = new Set(), kinds = new Set();
    (function walk(n) {
      if (typeof n === 'string') { const w = NOT_OURS.exec(n)?.[0]; if (w && !/^colored?$/i.test(w)) say(`"${w}" is not a word of the app: …${n.trim().slice(0, 60)}`); return; }
      if (Array.isArray(n)) { n.forEach(walk); return; }
      if (!n || typeof n !== 'object' || !('props' in n)) return;
      const { type, props: p } = n;
      if (type === kit.Ui && !isSaid(tidy(String(p.children)))) say(`"${p.children}" is not in the app`);
      if (type === kit.Model && !models.has(p.children)) say(`the Library has no model "${p.children}"`);
      if (type === kit.Node && !getNodeDef(p.type)) say(`there is no node "${p.type}"`);
      if (type === kit.NodeList && !getAllNodeDefs().some(p.of)) say('a list of nodes is empty');
      if (type === kit.To) say(goes(p.topic, p.at));
      if (type === kit.H) { if (heads.has(p.at)) say(`two headings are called "${p.at}"`); heads.add(p.at); }
      if ((type === kit.Pic || type === Graph) && !(p.alt?.length > 20)) say(`${p.id ?? 'a graph'} needs a text for those who cannot see it`);
      if (type === kit.Pic) {
        shown.add(p.id);
        const pic = PICTURES[p.id];
        if (!pic) say(`there is no picture "${p.id}"`);
        else for (const theme of ['nocturne', 'blender']) for (const s of pic.clip ? ['', '.still'] : ['']) {
          if (!existsSync(join(ROOT, 'public/help', `${p.id}.${theme}${s}.webp`))) say(`${p.id}.${theme}${s}.webp is missing`);
        }
      }
      if (type === Graph) { kinds.add(p.of.kind); if (kinds.size > 1) say('graphs of cells and of agents on one page: the nodes would show the wrong kind'); }
      if (typeof p.title === 'string') walk(p.title);
      if (type !== 'code' && type !== kit.Ui && type !== kit.Said) walk(p.children); // the app's own words are as they are
    })([t.title, t.lead, t.body()]);
  }
  return faults;
}

// --- the app's own texts ------------------------------------------------------------------------
const BRITISH = /(?<![\w$.])(\w*(?:colour|neighbour|behaviour|honour)\w*|centre[ds]?|catalogues?|cancell(?:ed|ing)|(?:re)?(?:initial|normal|raster|vector|material|organ|optim|summar)is(?:e[sd]?|ing|ation))(?![\w$])/i;
/** Sentences and labels; not one word alone (mostly an id) and not a piece of GPU code. */
const isRead = t => t.includes(' ') && !/@group|@vertex|@fragment|#version|\b[fiu]32\b|\bvec[234]\b/.test(t);
/** Without namesInTheCode, which Show Code quotes. */
const british = t => BRITISH.exec(t.replace(/\w*[a-z][A-Z]\w*/g, ''))?.[0];
const CODE = /&#?\w+;|INVALID_NI|\bdr\/dc|\bsplat\b|⇒|\b(?:bool|float)\b/;
const faultsOfTexts = (texts, defs) => [
  ...texts.filter(t => isRead(t) && british(t)).map(t => `the app says "${british(t)}" (American spelling, please): …${t.slice(0, 70)}`),
  ...defs.flatMap(d => [d.label, d.description, d.agentLabel, d.agentDescription].filter(t => t && (CODE.test(t) || british(t))).map(t => `the node ${d.type} says "${CODE.exec(t)?.[0] ?? british(t)}"`)),
];
if (faultsOfTexts(['Count of neighbours', 'behaviourStep', 'let colour : f32 = 1.0;', 'max(1, neighbourQueryRadius)'], [{ type: 'x', label: 'X', description: 'Turn by 90&deg;' }, { type: 'y', label: 'Neighbor' }]).length !== 2) {
  console.error('The check of the texts of the app is itself broken.'); process.exit(1);
}

// Whoever types the old spelling of a node, or a part of it, still finds it.
const labels = getAllNodeDefs().map(d => ({ label: d.label }));
for (const [typed, label] of [['behaviour', 'Behavior Step'], ['Neighbou', 'Neighbor'], ['neighbour census', 'Neighbor Census'], ['colour sc', 'Color Scale'], ['color sc', 'Color Scale']]) {
  const got = labels[bestMatch(labels, typed)].label;
  if (!got.startsWith(label)) { console.error(`Typing "${typed}" finds "${got}" instead of "${label}".`); process.exit(1); }
}

// --- a page that is wrong in every way ----------------------------------------------------------
const h = createElement;
const wrong = { id: 'wrong', title: 'Wrong', lead: 'A colour', body: () => [
  h(kit.Ui, null, 'Frobnicate the grid'), h(kit.Node, { type: 'noSuchNode' }), h(kit.Model, null, 'No Such Model'), h(kit.Pic, { id: 'no-such-picture', alt: 'A text that is long enough' }),
  h(kit.To, { topic: 'nowhere' }, 'x'), h(kit.To, { topic: 'wrong', at: 'nowhere' }, 'x'), h(kit.H, { at: 'a' }, 'A'), h(kit.H, { at: 'a' }, 'B'), h(kit.Pic, { id: 'no-such-picture', alt: '' }),
] };
const found = faultsOf([wrong], [wrong]).length;
if (found !== 10) { console.error(`The check itself is broken: it found ${found} of the 10 faults of the wrong page.`); process.exit(1); }

// --- the real ones ------------------------------------------------------------------------------
const shown = new Set(), faults = [...faultsOf(TOPICS, TOPICS, shown), ...faultsOfTexts([...said], getAllNodeDefs())], where = places(TOPICS);
for (const id of Object.keys(PICTURES)) if (!shown.has(id)) faults.push(`the picture ${id} is on no page`);
for (const l of appLinks) if (l.title) { if (!TOPICS.some(t => t.title === l.title)) faults.push(`${l.file} says "See Help › ${l.title}", and no page has that title`); }
else if (!where.has(l.topic) || (l.at && !where.get(l.topic).has(l.at))) faults.push(`${l.file} links to "${l.topic}${l.at ? `, ${l.at}` : ''}", which does not exist`);

const scenes = [];
for (const f of readdirSync(join(ROOT, 'scripts/help/scenes'))) scenes.push(...(await import(pathToFileURL(join(ROOT, 'scripts/help/scenes', f)).href)).default);
const stale = scenes.filter(s => PICTURES[s.id] && PICTURES[s.id].of !== sourceHash(ROOT, s.shows)).map(s => s.id);
if (stale.length) console.log(`${stale.length} pictures show files that changed since they were taken: ${stale.join(', ')}\n  npm run help:pictures -- --stale\n`);

for (const f of faults) console.log(`✗ ${f}`);
console.log(faults.length ? `\n${faults.length} things in the Help are wrong.` : `The Help is in order: ${TOPICS.length} pages, ${shown.size} pictures, ${appLinks.length} links from the app.`);
process.exit(faults.length ? 1 : 0);
