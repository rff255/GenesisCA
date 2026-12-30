// THE PICTURES OF THE HELP — taken from the real app, all of them by one command, in both themes.
//
//   npm run help:pictures                      all of them
//   npm run help:pictures -- --only sm         the ones whose id starts with "sm" (commas for more)
//   npm run help:pictures -- --stale           the ones whose files changed since they were taken
//   npm run help:pictures -- --list            which picture shows which part of the app
//
// What each picture shows is written in scripts/help/scenes/*.mjs. A scene uses the app as a
// person would, by the words on its buttons: if one is renamed or gone, the scene stops and
// says so, and the Help text needs the same change. See docs/areas/help.md.
//
// A picture is replaced only if it LOOKS different, so an unchanged app changes no file.
// It needs Chrome or Edge (HELP_BROWSER=<path> for another place) and never uses the graphics card.
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import sharp from 'sharp';
import { createServer } from 'vite';
import { grown, startApp, THEMES } from './help/app.mjs';
import { sourceHash } from './help/hash.mjs';
import { animate, encode, pixels } from './help/webp.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'public', 'help'), MANIFEST = join(ROOT, 'src', 'help', 'pictures.gen.ts');
const args = process.argv.slice(2), flag = n => args.includes(n), value = n => args[args.indexOf(n) + 1];

const scenes = [];
for (const f of readdirSync(join(ROOT, 'scripts/help/scenes')).sort()) scenes.push(...(await import(pathToFileURL(join(ROOT, 'scripts/help/scenes', f)).href)).default);
const twice = scenes.find((s, i) => scenes.findIndex(o => o.id === s.id) !== i);
if (twice) throw new Error(`two scenes are called ${twice.id}`);

const taken = existsSync(MANIFEST) ? JSON.parse(/\/\*json\*\/([\s\S]*?)\/\*end\*\//.exec(readFileSync(MANIFEST, 'utf8'))[1]) : {};
for (const s of scenes) sourceHash(ROOT, s.shows); // a file it names is gone: better now than after the work
const isStale = s => taken[s.id]?.of !== sourceHash(ROOT, s.shows);
if (flag('--list')) {
  for (const s of scenes) console.log(`${isStale(s) ? '*' : ' '} ${s.id.padEnd(28)} ${s.shows.join(', ')}`);
  console.log('\n* = a file it shows changed since it was taken');
  process.exit(0);
}
const only = flag('--only') ? value('--only').split(',') : null;
const todo = scenes.filter(s => (only ? only.some(o => s.id.startsWith(o)) : flag('--stale') ? isStale(s) : true));
mkdirSync(OUT, { recursive: true });

function writeManifest() {
  const now = Object.fromEntries(scenes.filter(s => taken[s.id]).map(s => [s.id, taken[s.id]]).sort(([a], [b]) => (a < b ? -1 : 1)));
  const lines = Object.entries(now).map(([id, v]) => `  ${JSON.stringify(id)}: ${JSON.stringify(v)}`).join(',\n');
  writeFileSync(MANIFEST, `// Written by scripts/help-pictures.mjs. Not by hand.\n// w, h: the size on the page. clip: it moves. of: what the files it shows looked like then.\nexport const PICTURES = /*json*/{\n${lines}\n}/*end*/ as const;\n\nexport type PictureId = keyof typeof PICTURES;\n`);
}

/** Is there a difference that somebody could see? */
async function looksDifferent(file, now) {
  if (!existsSync(file)) return true;
  const old = await pixels(readFileSync(file));
  if (old.w !== now.w || old.h !== now.h) return true;
  let n = 0;
  for (let i = 0; i < old.data.length; i += 3) {
    if (Math.abs(old.data[i] - now.data[i]) + Math.abs(old.data[i + 1] - now.data[i + 1]) + Math.abs(old.data[i + 2] - now.data[i + 2]) > 60) n++;
  }
  return n > 40;
}

const server = flag('--url') ? null : await createServer({ root: ROOT, logLevel: 'error', cacheDir: join(ROOT, 'node_modules/.vite-help'), server: { port: 51790, strictPort: false, hmr: false, watch: null } });
await server?.listen();
const url = flag('--url') ? value('--url') : server.resolvedUrls.local[0];
let failed = 0, changed = 0;
const started = Date.now(), queue = [...todo];
/** One browser that takes one scene after the other. Two of them: more would only wait for each other. */
async function work() {
  const app = await startApp(url);
  for (let s = queue.shift(); s; s = queue.shift()) await take(app, s);
  await app.stop();
}
await Promise.all(todo.length > 1 ? [work(), work()] : [work()]);

async function take(app, s) {
  const t = Date.now();
  try {
    app.clip = null;
    app.errors.length = 0;
    // Clips have many pictures, so theirs are smaller.
    await app.size(s.size?.[0] ?? 1280, s.size?.[1] ?? 800, s.clip ? 1 : undefined);
    // What the scene before it chose (the brush, the speed) is remembered: without this a picture depends on which others are taken.
    await app.eval(() => { try { localStorage.clear(); } catch { /* no page yet */ } });
    await app.open();
    const area = await s.run(app);
    let w, h, different = false, bytes = 0;
    const clip = app.clip;
    app.clip = null;
    if (!!clip !== !!s.clip) throw new Error('`clip: true` belongs to scenes that call record(), and only to them');
    if (clip) {
      if (clip.frames.length < 2) throw new Error('nothing was recorded');
      ({ w, h } = clip.area);
      for (const theme of THEMES) {
        const last = clip.frames[clip.frames.length - 1].shot[theme];
        const stillFile = join(OUT, `${s.id}.${theme}.still.webp`), file = join(OUT, `${s.id}.${theme}.webp`);
        const data = await animate(clip.frames.map(f => ({ ms: f.ms, data: f.shot[theme].data })), last.w, last.h);
        // The clip counts as changed with its last picture, or when its length does.
        if (await looksDifferent(stillFile, last) || !existsSync(file) || Math.abs(readFileSync(file).length - data.length) > data.length * 0.1) {
          different = true;
          writeFileSync(file, data);
          writeFileSync(stillFile, await encode(last.data, last.w, last.h));
        }
        bytes += readFileSync(file).length + readFileSync(stillFile).length;
      }
    } else {
      const a = grown(await app.box(area.of ?? area, area.root), area.pad);
      ({ w, h } = a);
      if (!s.pointer) await app.point(false);
      const shot = await app.shot(a);
      for (const theme of THEMES) {
        const file = join(OUT, `${s.id}.${theme}.webp`);
        if (await looksDifferent(file, shot[theme])) { different = true; writeFileSync(file, await encode(shot[theme].data, shot[theme].w, shot[theme].h)); }
        bytes += readFileSync(file).length;
      }
    }
    if (app.errors.length) throw new Error(`the app reported: ${app.errors[0].slice(0, 300)}`);
    taken[s.id] = { w, h, ...(clip ? { clip: true } : {}), of: sourceHash(ROOT, s.shows) };
    writeManifest();
    if (different) changed++;
    console.log(`${different ? 'new ' : 'same'}  ${s.id.padEnd(28)} ${`${w}x${h}`.padEnd(10)} ${(bytes / 1024).toFixed(0).padStart(5)} KB  ${((Date.now() - t) / 1000).toFixed(1)} s`);
  } catch (e) {
    failed++;
    console.error(`FAIL  ${s.id}: ${e.message}`);
    // What was on the screen, to see why (HELP_DEBUG=<folder>).
    if (process.env.HELP_DEBUG) {
      const seen = (await app.shot({ x: 0, y: 0, w: s.size?.[0] ?? 1280, h: s.size?.[1] ?? 800 })).nocturne;
      await sharp(seen.data, { raw: { width: seen.w, height: seen.h, channels: 3 } }).png().toFile(join(process.env.HELP_DEBUG, `fail-${s.id}.png`));
    }
  }
}
await server?.close();
// Files of scenes that are gone.
const names = new Set(scenes.flatMap(s => THEMES.flatMap(t => [`${s.id}.${t}.webp`, ...(taken[s.id]?.clip ? [`${s.id}.${t}.still.webp`] : [])])));
for (const f of readdirSync(OUT)) if (!names.has(f)) { rmSync(join(OUT, f)); console.log(`gone  ${f}`); }
writeManifest();
const total = readdirSync(OUT).reduce((n, f) => n + readFileSync(join(OUT, f)).length, 0);
console.log(`\n${todo.length - failed} pictures, ${changed} of them new, ${failed} failed. ${((Date.now() - started) / 1000).toFixed(0)} s. All pictures: ${(total / 1048576).toFixed(1)} MB.`);
process.exit(failed ? 1 : 0);
