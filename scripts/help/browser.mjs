// A real browser without a window, driven over the DevTools protocol. No dependency:
// Node 22 has a WebSocket, and Edge or Chrome is on every Windows machine.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PLACES = [
  process.env.HELP_BROWSER,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
];

export const sleep = ms => new Promise(r => setTimeout(r, ms));

/** Starts the browser. The graphics card is not used: WebGL is computed on the CPU and
 *  WebGPU is off, so a capture never disturbs what else runs on the card. `card`: it is used,
 *  only by verify-app-card.mjs; 'cpu': WebGPU is there, computed on the CPU. */
export async function startBrowser({ width = 1440, height = 900, scale = 1, card = false } = {}) {
  const exe = PLACES.find(p => p && existsSync(p));
  if (!exe) throw new Error('No Chrome or Edge found. Set HELP_BROWSER to the path of one.');
  const profile = mkdtempSync(join(tmpdir(), 'gca-help-'));
  const child = spawn(exe, [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--mute-audio',
    ...(card === 'cpu' ? ['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : card ? ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist'] : ['--disable-gpu', '--enable-unsafe-swiftshader']),
    '--hide-scrollbars', '--force-color-profile=srgb',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows', 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  const wsUrl = await new Promise((ok, no) => {
    let text = '';
    const t = setTimeout(() => no(new Error(`the browser did not start:\n${text}`)), 30000);
    child.stderr.on('data', d => {
      text += d;
      const m = /DevTools listening on (ws:\S+)/.exec(text);
      if (m) { clearTimeout(t); ok(m[1]); }
    });
    child.on('exit', c => { clearTimeout(t); no(new Error(`the browser ended with ${c}:\n${text}`)); });
  });
  const ws = new WebSocket(wsUrl);
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
  let next = 1;
  const waiting = new Map(), listeners = new Map();
  ws.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (m.id) {
      const w = waiting.get(m.id);
      waiting.delete(m.id);
      if (m.error) w?.no(new Error(`${w.method}: ${m.error.message}`)); else w?.ok(m.result);
    } else for (const f of listeners.get(m.method) ?? []) f(m.params);
  };
  // When the browser goes away it answers nothing any more, often not even `Browser.close`. Who
  // still waits would wait forever.
  ws.onclose = () => { for (const w of waiting.values()) w.no(new Error(`${w.method}: the browser is gone`)); waiting.clear(); };
  const raw = (method, params = {}, sessionId) => new Promise((ok, no) => {
    if (ws.readyState !== WebSocket.OPEN) return no(new Error(`${method}: the browser is gone`));
    const id = next++;
    waiting.set(id, { ok, no, method });
    ws.send(JSON.stringify({ id, method, params, sessionId }));
  });
  const { targetInfos } = await raw('Target.getTargets');
  const { sessionId } = await raw('Target.attachToTarget', { targetId: targetInfos.find(t => t.type === 'page').targetId, flatten: true });
  const send = (method, params) => raw(method, params, sessionId);
  const on = (method, f) => listeners.set(method, [...(listeners.get(method) ?? []), f]);
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false });
  return {
    send, on,
    /** The process of this browser that talks to the card ends, as after a crash of the driver. */
    crashGpu: () => raw('Browser.crashGpuProcess').catch(() => {}),
    async stop() {
      try { await raw('Browser.close'); } catch { /* already gone */ }
      child.kill();
      await sleep(400);
      try { rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* Windows keeps a file a little longer */ }
    },
  };
}
