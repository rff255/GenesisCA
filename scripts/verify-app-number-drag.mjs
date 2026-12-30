// Dragging number fields (src/modeler/vpl/widgets/numberDrag.ts) in the REAL app, in a browser
// without a window and without a graphics card.
//
//   - the arithmetic: limits, steps, whole numbers, Shift, there and back;
//   - a click opens the field for typing, and in an open field the mouse selects text;
//   - a model attribute reaches the running simulation while it is dragged; Escape takes it back;
//   - everywhere else a drag is one change: a grid size, a panel of the Modeler, one undo step for
//     the agents, one recompile in Live;
//   - on a node neither the node, nor the canvas, nor a selection moves, also zoomed and with Shift;
//   - a disabled field does nothing.
//
// Each check has its control: the same on sources with one line of the feature taken out.
//
//   node scripts/verify-app-number-drag.mjs         (both runs, side by side)
//   node scripts/verify-app-number-drag.mjs --run   (without the controls)
import { fork } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SELF = fileURLToPath(import.meta.url), ROOT = resolve(dirname(SELF), '..');
const FILE = 'src/modeler/vpl/widgets/numberDrag.ts';

/** What the control takes out, and the checks that must then fail. */
const WITHOUT = [
  ['at = Math.min(high, Math.max(low, at + px * (fine ? FINE : 1)));', 'at += px;', ['arithmetic']],
  ['Math.abs(e.clientX - p.x) < THRESHOLD', 'false', ['click and type']],
  ['if (f.live) f.commit(n);', 'if (!f.live) f.commit(n);', ['model attribute', 'undo', 'Live']],
  ['  cancelDrag();\n', '', ['Escape']],
  ["'nodrag nopan nokey'", "''", ['on a node']],
  ['field.disabled || ', '', ['disabled']],
];

if (process.argv[2] === '--run' || process.argv[2] === '--broken') {
  const broken = process.argv[2] === '--broken';
  const { createServer } = await import('vite');
  const { startApp } = await import('./help/app.mjs');
  const server = await createServer({
    root: ROOT, logLevel: 'error', cacheDir: join(ROOT, 'node_modules/.vite-help'),
    server: { port: broken ? 51831 : 51821, strictPort: false, hmr: false, watch: null },
    plugins: broken ? [{
      name: 'without', enforce: 'pre',
      transform(code, id) {
        if (!id.split('?')[0].replaceAll('\\', '/').endsWith(FILE)) return null;
        code = code.replaceAll('\r\n', '\n');
        for (const [from, to] of WITHOUT) {
          if (!code.includes(from)) throw new Error(`the control no longer finds "${from}"`);
          code = code.replace(from, to);
        }
        return code;
      },
    }] : [],
  });
  await server.listen();
  const app = await startApp(server.resolvedUrls.local[0]);
  const results = {};
  const controlled = new Set(WITHOUT.flatMap(w => w[2]));
  const began = Date.now();
  const check = async (name, fn) => {
    if (broken && !controlled.has(name)) return;
    app.errors.length = 0;
    let bad;
    try { bad = await fn(); } catch (e) { bad = String(e.message ?? e); }
    if (!bad && app.errors.length) bad = `uncaught: ${app.errors[0].slice(0, 160)}`;
    results[name] = bad || 'ok';
    if (process.env.TELL) console.error(broken ? 'control' : '', name, results[name], await value().catch(() => ''), Math.round((Date.now() - began) / 1000));
    if (!broken) console.log(`${bad ? '✗' : '✓'} ${name}${bad ? `: ${bad}` : ''}`);
  };

  /** The number field beside `label` (or the first one that `css:` finds): marked, scrolled to, measured. */
  const field = label => app.until(label => {
    const some = 'input[data-number-drag]';
    let e;
    if (label.startsWith('css:')) e = document.querySelector(label.slice(4));
    else {
      const own = n => [...n.childNodes].filter(c => c.nodeType === 3).map(c => c.data).join('').trim();
      e = [...document.querySelectorAll('span,label,div')].find(n => own(n) === label && n.getBoundingClientRect().width);
      while (e && !e.querySelector(some)) e = e.parentElement;
      e = e?.querySelector(some);
    }
    if (!e) return null;
    window.__field = e;
    e.scrollIntoView({ block: 'nearest' });
    const r = e.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  }, label);
  const value = () => app.eval(() => window.__field.value);
  const isOpen = () => app.eval(() => document.activeElement === window.__field);
  const down = async (at, modifiers = 0) => { await app.move(at); await app.mouse('mousePressed', { button: 'left', buttons: 1, clickCount: 1, modifiers }); };
  /** In up to ten moves: a hand makes many small ones. */
  const by = async (dx, modifiers = 0) => {
    const from = app.at.x, n = Math.min(10, Math.ceil(Math.abs(dx) / 4));
    for (let i = 1; i <= n; i++) {
      app.at = { ...app.at, x: from + Math.round(dx * i / n) };
      await app.mouse('mouseMoved', { button: 'left', buttons: 1, modifiers });
    }
  };
  const up = async (modifiers = 0) => { await app.mouse('mouseReleased', { button: 'left', clickCount: 1, modifiers }); await app.sleep(60); };
  /** Counts what the worker is sent. */
  const listen = () => app.eval(() => {
    const w = window.__simWorker;
    window.__sent = [];
    w.real ??= w.postMessage.bind(w);
    w.postMessage = (m, t) => { window.__sent.push(JSON.parse(JSON.stringify({ type: m.type, attrs: m.attrs ?? null }))); return w.real(m, t); };
  });
  const sent = type => app.eval(t => window.__sent.filter(m => m.type === t), type);

  await app.open().catch(() => app.open());
  process.send?.('open');

  await check('arithmetic', () => app.make([`/${FILE}`], ({ dragFrom }) => {
    /** `moves`: pixels, one by one; 'f5' is 5 with Shift. */
    const go = (start, limits, ...moves) => { const d = dragFrom(start, limits); let v; for (const m of moves) v = typeof m === 'string' ? d(Number(m.slice(1)), true) : d(m); return v; };
    const cases = [
      ['one step in 5 pixels', go(3, { integer: true }, 5), 4],
      ['whole, never below its minimum', go(3, { integer: true, min: 1 }, -500), 1],
      ['back from a limit at once', go(3, { integer: true, min: 1 }, -500, 5), 2],
      ['there and back', go(37, { integer: true }, 311, -311), 37],
      ['3000 is within reach', go(3, { integer: true }, 700) > 3000, true],
      ['a range is crossed in 200 pixels', go(0, { min: 0, max: 1 }, 100), 0.5],
      ['the maximum itself, also off the steps', go(1, { min: 0, max: 0.1234 }, 999), 0.1234],
      ['a step from where it was', go(0.52, { step: 0.05 }, 10), 0.62],
      ['no noise of binary fractions', go(0.1, { step: 0.1 }, 10), 0.3],
      ['a small number moves by little', Math.abs(go(0.0545, {}, 5) - 0.0545) < 0.005, true],
      ['through zero', go(0.5, {}, -600) < 0, true],
      ['Shift is ten times finer', go(0, { min: 0, max: 1 }, 'f100'), 0.05],
      ['an empty range', go(4, { min: 4, max: 4, integer: true }, 50), 4],
      ['never -0', Object.is(go(1, { integer: true }, -5), 0), true],
    ];
    return cases.filter(([, got, want]) => got !== want).map(([what, got, want]) => `${what}: ${got}, not ${want}`).join('; ');
  }));

  await app.load('Gray-Scott Reaction-Diffusion');
  await app.mode('Simulator');
  await app.until(() => !!window.__simWorker);
  const F = 'F (feed rate)';
  await check('click and type', async () => {
    const at = await field(F), cursor = () => app.eval(() => getComputedStyle(window.__field).cursor);
    if (await cursor() !== 'ew-resize') return `the pointer over it is "${await cursor()}"`;
    await down(at); await by(1); await up();   // a hand is never quite still
    if (!await isOpen()) return 'a click does not open it';
    if (await cursor() === 'ew-resize') return 'an open field still looks as if it could be dragged';
    await app.type('0.03');
    if (await value() !== '0.03') return `typed 0.03, it says ${await value()}`;
    await down(at); await by(-40); await up();
    if (await value() !== '0.03') return `the mouse changed an open field to ${await value()}`;
    if (!await app.eval(() => window.__field.selectionStart !== window.__field.selectionEnd)) return 'the mouse selects no text in an open field';
    await app.key('ArrowDown');
    const v = await value();
    await app.eval(() => document.activeElement.blur());
    return v === '0' ? '' : `the arrow key went to ${v}, not 0`;
  });
  await check('model attribute', async () => {
    const at = await field(F), before = Number(await value());
    await listen();
    await down(at); await by(3); await by(40);   // the first 3 pixels only tell a drag from a click
    const during = (await sent('updateModelAttrs')).length, v = Number(await value());
    await up();
    const all = await sent('updateModelAttrs');
    if (Math.abs(v - before - 0.02) > 0.0011) return `40 pixels went from ${before} to ${v}`;
    if (during < 5) return `the simulation heard ${during} values during the drag`;
    if (Object.values(all.at(-1).attrs)[0] !== v) return `the simulation has ${JSON.stringify(all.at(-1).attrs)}, the field ${v}`;
    if (await isOpen()) return 'the drag opened the field';
    await down(at); await by(400); await up();
    return await value() === '0.1' ? '' : `beyond its maximum: ${await value()}`;
  });
  await check('Escape', async () => {
    const at = await field(F), before = await value();
    await listen();
    await down(at); await by(-60);
    if (await value() === before) return 'nothing moved';
    const n = await app.generation();
    await app.key('Escape');
    await by(-30); await up();
    if (await value() !== before) return `it says ${await value()}, not ${before}`;
    const last = (await sent('updateModelAttrs')).at(-1);
    if (last && Object.values(last.attrs)[0] !== Number(before)) return `the simulation kept ${JSON.stringify(last.attrs)}`;
    return (await sent('reset')).length || await app.generation() !== n ? 'it also reset the simulation' : '';
  });
  await check('grid size', async () => {
    const at = await field('W'), before = Number(await value());
    await listen();
    await down(at); await by(30); await up();
    const v = Number(await value());
    if (!Number.isInteger(v) || v <= before) return `${before} became ${v}`;
    const n = await app.eval(() => window.__sent.length);
    if (n) return `the worker was sent ${n} messages before Resize`;
    return '';
  });

  await app.mode('Modeler');
  await check('panel of the Modeler', async () => {
    await app.click('Properties');
    const at = await field('Width'), before = Number(await value());
    await down(at); await by(33); await up();
    const v = await value();
    if (!(Number(v) > before) || !Number.isInteger(Number(v))) return `${before} became ${v}`;
    await app.mode('Simulator'); await app.mode('Modeler');   // drawn again from the model
    await field('Width');
    return await value() === v ? '' : `the model has ${await value()}, not ${v}`;
  });

  // Coagulation: a rule with a Constant, and fields beside the inputs of nodes.
  await app.load('Coagulation');
  await app.mode('Live');
  await app.until(() => !!document.querySelector('.react-flow__node input[data-number-drag]'));
  await app.sleep(800);
  /** A number field of a node that is all on the screen, in the middle of the graph. */
  const onNode = () => app.until(() => {
    const pane = document.querySelector('.react-flow').getBoundingClientRect();
    const all = [...document.querySelectorAll('.react-flow__node input[data-number-drag]')].map(e => ({ e, r: e.getBoundingClientRect() }))
      .filter(({ e, r }) => r.x > pane.x + 60 && r.right < pane.right - 60 && r.y > pane.y + 60 && r.bottom < pane.bottom - 60 && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === e);
    if (!all.length) return null;
    const { e, r } = all[0];
    window.__field = e;
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  });
  const canvas = () => app.eval(() => JSON.stringify([
    document.querySelector('.react-flow__viewport').style.transform,
    window.__field.closest('.react-flow__node').style.transform,
    document.querySelectorAll('.react-flow__node.selected').length, !!document.querySelector('.react-flow__selection')]));
  await check('Live', async () => {
    const at = await onNode(), before = await value();
    await listen();
    await down(at);
    for (let i = 0; i < 2; i++) { await by(25); await app.sleep(500); }   // a slow drag: Live waits 0.4 s
    const during = (await sent('recompile')).length;
    await up(); await app.sleep(900);
    const n = (await sent('recompile')).length;
    if (await value() === before) return 'nothing moved';
    return during || n !== 1 ? `${during} recompiles during the drag, ${n} in all, not 0 and 1` : '';
  });
  await app.mode('Modeler');
  await app.sleep(600);
  await check('on a node', async () => {
    for (const [what, zoom, modifiers] of [['as it opens', 0, 0], ['zoomed in, with Shift', -300, 8]]) {
      let at = await onNode();
      if (zoom) { await app.wheel(at, zoom); at = await onNode(); }
      const [was, before] = [await canvas(), await value()];
      if (modifiers) await app.eval(() => { for (const t of [window, document]) t.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift', code: 'ShiftLeft', shiftKey: true, bubbles: true })); });
      await down(at, modifiers); await by(modifiers ? 120 : 40, modifiers);
      const now = await canvas();
      await up(modifiers);
      if (modifiers) await app.eval(() => { for (const t of [window, document]) t.dispatchEvent(new KeyboardEvent('keyup', { key: 'Shift', code: 'ShiftLeft', bubbles: true })); });
      if (await value() === before) return `${what}: nothing moved`;
      if (now !== was) return `${what}: the canvas went from ${was} to ${now}`;
    }
    return '';
  });

  await app.load('Boids - Flocking');
  await app.mode('Modeler');
  await check('undo', async () => {
    await app.click('Agents');
    await app.until(() => !!document.querySelector('[data-setting] input[data-number-drag]'));
    const at = await field('css:[data-setting] input[data-number-drag]'), before = await value();
    await down(at); await by(-20);
    const half = await value();
    await app.sleep(1100); await by(-20); await up();   // longer than typing counts as one step
    const v = await value();
    if (half === before || v === half) return `it did not move twice: ${before}, ${half}, ${v}`;
    await app.key('Ctrl+z');
    await app.sleep(200);
    await field('css:[data-setting] input[data-number-drag]');
    return await value() === before ? '' : `from ${before} to ${v}, and one undo gives ${await value()}`;
  });

  await check('disabled', async () => {
    const count = '[data-setting="seedCount"] input';
    await app.click('Start');   // this part of the panel is closed at first
    await app.eval(css => document.querySelector(css).scrollIntoView({ block: 'center' }), count);
    await app.click('None', { root: 'css:[data-setting="seedPattern"]' });
    const at = await field(`css:${count}`), before = await value();
    if (!await app.eval(() => window.__field.disabled)) return 'this field is not disabled';
    await down(at); await by(40);
    const during = await value();
    await up();
    return during === before && await value() === before ? '' : `from ${before} to ${during}, then ${await value()}`;
  });

  await app.stop();
  await server.close();
  if (process.send) await new Promise(r => process.send(results, r));
  process.exit(Object.values(results).some(r => r !== 'ok') ? 1 : 0);
}

let opened = () => {};
const run = how => new Promise(done => {
  const p = fork(SELF, [how], { stdio: ['ignore', how === '--run' ? 'inherit' : 'ignore', 'inherit', 'ipc'] });
  let results = null;
  p.on('message', m => { if (m === 'open') opened(); else results = m; });
  p.on('exit', () => { opened(); done(results); });
});
const isOpen = new Promise(r => { opened = r; });
const first = run('--run');
await isOpen;   // the two starts at once are too much for a small computer
const [now, broken] = await Promise.all([first, run('--broken')]);
let bad = !now || Object.values(now).some(r => r !== 'ok');
if (!broken) { console.log('✗ the control did not come to its end'); bad = true; } else {
  const passed = WITHOUT.flatMap(([from, , names]) => names.filter(n => broken[n] === 'ok').map(n => `✗ CONTROL: "${n}" passes without: ${from}`));
  console.log(passed.join('\n') || '✓ the controls fail as they should');
  bad ||= passed.length > 0;
}
process.exit(bad ? 1 : 0);
