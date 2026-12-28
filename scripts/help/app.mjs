// Drives the real app for the pictures of the Help: finds things by the words a person reads,
// moves a pointer that can be seen, and takes every picture in both themes.
import { sleep, startBrowser } from './browser.mjs';
import { pixels } from './webp.mjs';

export const THEMES = ['nocturne', 'blender'];
const SIZE = { width: 1280, height: 800 };
const SCALE = 1.5;

/** Runs in the page. The pointer is ours, as a browser without a window draws none. */
function helper() {
  Object.defineProperty(Navigator.prototype, 'gpu', { get: () => undefined }); // never the graphics card
  const css = document.createElement('style');
  css.textContent = `*{transition:none!important;caret-color:transparent!important}
    #hp{position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;display:none}
    #hp svg{display:block;filter:drop-shadow(0 1px 2px #000a)}
    #hp i{position:absolute;left:-13px;top:-13px;width:26px;height:26px;border-radius:50%;border:3px solid #ffd166;opacity:0;box-sizing:border-box}
    #hp.down i{opacity:1;background:#ffd16655}
    #hp b{position:absolute;left:18px;top:20px;padding:3px 8px;border-radius:5px;background:#ffd166;color:#111;font:600 13px 'Segoe UI',sans-serif;white-space:nowrap}
    #hp b:empty{display:none}`;
  const p = document.createElement('div');
  p.id = 'hp';
  p.innerHTML = '<i></i><svg width="20" height="24" viewBox="0 0 20 24"><path d="M2 1v18l5-4 3.200 7.300 3-1.300-3.200-7.200H16.500z" fill="#fff" stroke="#111" stroke-width="1.400"/></svg><b></b>';
  const put = () => { document.head.append(css); document.body.append(p); };
  if (document.body) put(); else addEventListener('DOMContentLoaded', put);
  const seen = e => {
    const r = e.getBoundingClientRect(), s = getComputedStyle(e);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
  };
  const own = e => [...e.childNodes].filter(n => n.nodeType === 3).map(n => n.data).join('').trim();
  window.__help = {
    /** 'css:…' or the words on it: text, title, label or placeholder. The smallest that fits. */
    find(what, root) {
      const from = root ? this.find(root) : document;
      if (!from) return null;
      if (what.startsWith('css:')) return [...from.querySelectorAll(what.slice(4))].find(seen) ?? null;
      const all = [...from.querySelectorAll('*')].filter(e => !p.contains(e) && seen(e));
      const exact = t => (t ?? '').replace(/\s+/g, ' ').trim() === what;
      return all.find(e => own(e) === what) ?? all.filter(e => exact(e.textContent)).pop()
        ?? all.find(e => exact(e.title) || exact(e.getAttribute('aria-label')) || exact(e.placeholder))
        ?? all.find(e => own(e).startsWith(what)) ?? all.find(e => (e.title ?? '').startsWith(what)) ?? null;
    },
    box(what, root) {
      const e = this.find(what, root);
      if (!e) return null;
      const r = e.getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height };
    },
    pointer: p,
  };
}

export async function startApp(url) {
  const b = await startBrowser({ ...SIZE, scale: SCALE });
  const errors = [];
  b.on('Runtime.exceptionThrown', e => errors.push(e.exceptionDetails.exception?.description ?? e.exceptionDetails.text));
  b.on('Page.javascriptDialogOpening', () => b.send('Page.handleJavaScriptDialog', { accept: true }));
  await b.send('Page.addScriptToEvaluateOnNewDocument', { source: `(${helper})()` });

  const app = {
    errors, sleep,
    width: SIZE.width,
    clip: null, // { area, frames } while one is being made

    async eval(fn, ...args) {
      const r = await b.send('Runtime.evaluate', {
        expression: typeof fn === 'string' ? fn : `(${fn})(${args.map(a => JSON.stringify(a) ?? 'undefined').join(',')})`, awaitPromise: true, returnByValue: true,
      });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value;
    },
    async until(fn, ...args) {
      for (let i = 0; i < 120; i++) {
        const v = await app.eval(fn, ...args);
        if (v) return v;
        await sleep(50);
      }
      throw new Error(`it never came: ${args.length ? JSON.stringify(args) : fn}`);
    },
    /** Where something is; waits until it is there. */
    box: (what, root) => (typeof what === 'object' ? what : app.until((w, r) => window.__help.box(w, r), what, root)),
    has: (what, root) => app.eval((w, r) => !!window.__help.find(w, r), what, root),

    async open() {
      await b.send('Page.navigate', { url });
      await app.until(() => !document.getElementById('splash') && !!window.__help?.find('Modeler'));
      // Only the developer sees these; the pictures show what everybody has.
      await app.eval(() => { const s = window.__help.find('Style Reference'); if (s) s.style.display = 'none'; });
      app.at = { x: SIZE.width / 2, y: SIZE.height / 2 };
    },
    async size(width, height, scale = SCALE) {
      app.width = width;
      await b.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false });
      await sleep(200);
    },
    async mode(name) {
      await app.eval(n => [...document.querySelectorAll('nav button')].find(x => x.textContent.trim() === n).click(), name);
      await sleep(400);
    },
    /** Opens a model of the Library, or one made here, as if its file was dropped on the window. */
    async load(model, { asIs = false } = {}) {
      await app.eval(async (m, asIs) => {
        const it = typeof m === 'string' ? await (await fetch(`/models/${encodeURIComponent(m)}.gcaproj`)).json() : m;
        // WebAssembly, whatever the model asks for: there is no graphics card here.
        if (!asIs) {
          Object.assign(it.properties, { engine: 'wasm', useWasm: true, useWebGPU: false });
          if (it.centerBased) it.centerBased.agentTarget = 'wasm';
        }
        const text = JSON.stringify(it);
        const data = new DataTransfer();
        data.items.add(new File([text], typeof m === 'string' ? `${m}.gcaproj` : 'Example.gcaproj'));
        window.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
      }, model, asIs);
      for (let i = 0; i < 100 && !(await app.has('Discard unsaved changes?')) && !(await app.eval(() => /loaded successfully/.test(document.body.textContent))); i++) await sleep(50);
      if (await app.has('Discard unsaved changes?')) await app.eval(() => window.__help.find('Load', 'css:[role=dialog]')?.click() ?? window.__help.find('Load').click());
      await app.until(() => /loaded successfully/.test(document.body.textContent));
      await sleep(600);
      await app.eval(() => { for (const e of document.querySelectorAll('div')) if (/^Model ".*" loaded successfully\.$/.test(e.textContent) && !e.children.length) e.style.display = 'none'; });
    },
    /** Drops a file on the window: its text, or a data URL. */
    drop: (name, content) => app.eval(async (name, content) => {
      const data = new DataTransfer();
      data.items.add(new File([content.startsWith('data:') ? await (await fetch(content)).blob() : content], name, content.startsWith('data:') ? { type: content.slice(5, content.indexOf(';')) } : undefined));
      window.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
    }, name, content),
    /** The same random numbers in every run, so that the same scene gives the same pictures. */
    async seed(n = 7) {
      await app.until(() => !!window.__simWorker);
      await app.eval(n => window.__simWorker.postMessage({ type: 'setRngSeed', seed: n }), n);
      await sleep(50);
    },
    /** One generation, by its key. In a clip each one is a picture. */
    async steps(n, ms = 120) {
      await app.eval(() => document.activeElement?.blur()); // a list or a field would take the key
      for (let i = 0; i < n; i++) {
        const before = await app.generation();
        await app.key(' ');
        for (let k = 0; (await app.generation()) === before; k++) { if (k > 80) throw new Error('the key for one step did nothing'); await sleep(15); }
        if (app.clip && ms) { await sleep(60); await app.frame(ms); }
      }
    },
    /** Many generations that nobody sees, all but the last in one go. */
    async skip(n) {
      const to = await app.generation() + n - 1;
      await app.eval(count => window.__simWorker.postMessage({ type: 'step', count, activeViewer: '', skipColorPass: true }), n - 1);
      for (let k = 0; (await app.generation()) < to; k++) { if (k > 1200) throw new Error('the simulation did not get there'); await sleep(25); }
      await app.steps(1, 0);
    },
    /** From the worker itself: the number on the screen comes a little later. */
    generation: () => app.eval(() => {
      const w = window.__simWorker;
      if (!w) return 0;
      if (!w.helpGen) { w.helpGen = { n: 0 }; w.addEventListener('message', e => { if (typeof e.data?.generation === 'number') w.helpGen.n = e.data.generation; }); }
      return w.helpGen.n;
    }),
    /** Runs `fn(modules…, model, …args)` in the page with modules of the app, to build a model with its own functions. */
    make: (paths, fn, ...args) => app.eval(`(async () => (${fn})(...await Promise.all(${JSON.stringify(paths)}.map(p => import(p))), ...${JSON.stringify(args)}))()`),

    // --- the pointer ---
    async point(show = true) { await app.eval(s => { window.__help.pointer.style.display = s ? 'block' : 'none'; }, show); await app.mouse('mouseMoved'); },
    async mouse(type, more = {}) {
      await b.send('Input.dispatchMouseEvent', { type, x: app.at.x, y: app.at.y, ...more });
      await app.eval((x, y, right) => {
        const { pointer } = window.__help, words = pointer.querySelector('b');
        pointer.style.transform = `translate(${x}px,${y}px)`;
        const w = words.offsetWidth;
        words.style.left = `${Math.min(18, right - x - w - 8)}px`; // never cut off at the side of the clip
      }, app.at.x, app.at.y, app.clip ? app.clip.area.x + app.clip.area.w : app.width);
    },
    async say(text) { await app.eval(t => { window.__help.pointer.querySelector('b').textContent = t; }, text ?? ''); await app.mouse('mouseMoved'); },
    async press(on) { await app.eval(o => window.__help.pointer.classList.toggle('down', o), on); },
    /** To the middle of something (or `dx`, `dy` from it), in steps that a clip shows. */
    async move(what, { dx = 0, dy = 0, root, steps, buttons = 0, modifiers = 0 } = {}) {
      const r = typeof what === 'object' && what.w === undefined ? { ...what, w: 0, h: 0 } : await app.box(what, root);
      const to = { x: r.x + r.w / 2 + dx, y: r.y + r.h / 2 + dy }, from = { ...app.at };
      const n = steps ?? (app.clip ? Math.max(4, Math.min(14, Math.round(Math.hypot(to.x - from.x, to.y - from.y) / 40))) : buttons ? 6 : 1);
      for (let i = 1; i <= n; i++) {
        const t = i / n, s = t * t * (3 - 2 * t);
        app.at = { x: from.x + (to.x - from.x) * s, y: from.y + (to.y - from.y) * s };
        await app.mouse('mouseMoved', { buttons, button: { 1: 'left', 2: 'right', 4: 'middle' }[buttons] ?? 'none', modifiers });
        if (app.clip) await app.frame(45);
      }
    },
    async click(what, { count = 1, button = 'left', modifiers = 0, ...where } = {}) {
      await app.move(what, where);
      const buttons = button === 'right' ? 2 : 1;
      for (let i = 1; i <= count; i++) {
        await app.press(true);
        await app.mouse('mousePressed', { button, buttons, clickCount: i, modifiers });
        if (app.clip) await app.frame(110);
        await app.mouse('mouseReleased', { button, clickCount: i, modifiers });
        await app.press(false);
        if (app.clip) await app.frame(count > 1 ? 70 : 120);
      }
      await sleep(120);
    },
    async drag(from, to, { button = 'left', modifiers = 0, hold = 0, a = {}, z = {} } = {}) {
      const buttons = button === 'right' ? 2 : button === 'middle' ? 4 : 1;
      await app.move(from, a);
      await app.press(true);
      await app.mouse('mousePressed', { button, buttons, clickCount: 1, modifiers });
      if (app.clip) await app.frame(200);
      if (hold) await sleep(hold);
      await app.move(to, { ...z, buttons, modifiers });
      if (app.clip) await app.frame(250);
      await app.mouse('mouseReleased', { button, clickCount: 1, modifiers });
      await app.press(false);
      await sleep(120);
    },
    /** 'Enter', 'a', 'Ctrl+d', … */
    async key(name) {
      const parts = name.split('+'), key = parts.pop();
      const modifiers = parts.reduce((n, p) => n | { Alt: 1, Ctrl: 2, Shift: 8 }[p], 0);
      const code = { Enter: 13, Escape: 27, Delete: 46, Tab: 9, ' ': 32, Backspace: 8, End: 35, ']': 221, '[': 219 }[key] ?? key.toUpperCase().charCodeAt(0);
      const text = key === 'Enter' ? '\r' : key.length === 1 && !modifiers ? key : undefined;
      const base = { key, code: key.length === 1 && /[a-z]/i.test(key) ? `Key${key.toUpperCase()}` : key === ' ' ? 'Space' : key, windowsVirtualKeyCode: code, modifiers };
      await b.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', text, ...base });
      await b.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
      await sleep(80);
    },
    async type(text) {
      for (const c of text) {
        await b.send('Input.insertText', { text: c });
        if (app.clip) await app.frame(80);
      }
      await sleep(60);
    },
    async wheel(what, dy, { modifiers = 0 } = {}) { await app.move(what); await b.send('Input.dispatchMouseEvent', { type: 'mouseWheel', ...app.at, deltaX: 0, deltaY: dy, modifiers }); await sleep(150); },

    // --- pictures ---
    async shot(area) {
      // A machine without a graphics card says so; the reader's has one, or says it itself.
      await app.eval(() => { for (const e of document.querySelectorAll('div,span')) if (/^\W*\[webgpu\] init failed/.test(e.textContent) && e.textContent.length < 90) e.style.display = 'none'; });
      const out = {};
      for (const theme of THEMES) {
        await app.eval(async t => {
          if (document.documentElement.dataset.theme === t) return;
          document.documentElement.dataset.theme = t;
          const s = document.querySelector('nav select'); // says the theme too
          if (s) s.value = t;
          await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        }, theme);
        const { data } = await b.send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true, clip: { x: area.x, y: area.y, width: area.w, height: area.h, scale: 1 } });
        out[theme] = await pixels(Buffer.from(data, 'base64'));
      }
      return out;
    },
    /** From here on every move, click and key press is recorded. */
    async record(what, { root, pad } = {}) { app.clip = { area: grown(await app.box(what, root), pad), frames: [] }; await app.point(); await app.frame(700); },
    async frame(ms) { if (app.clip) app.clip.frames.push({ ms, shot: await app.shot(app.clip.area) }); },
    /** Lets something be read: the clip stands still for `ms`. */
    hold: ms => app.frame(ms),
    stop: () => b.stop(),
  };
  return app;
}

/** Whole pixels, a little larger if asked, never outside the window. */
export function grown(r, pad = 0) {
  const x = Math.max(0, Math.floor(r.x - pad)), y = Math.max(0, Math.floor(r.y - pad));
  // Even at the scale of the pictures.
  const even = n => Math.max(4, Math.round(n / 4) * 4);
  return { x, y, w: even(r.w + 2 * pad), h: even(r.h + 2 * pad) };
}
