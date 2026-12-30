import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { viteSingleFile } from 'vite-plugin-singlefile'
import { readdirSync, readFileSync, writeFileSync, existsSync, mkdirSync, unlinkSync } from 'fs'
import { join, resolve, dirname } from 'path'
import { fileURLToPath } from 'url'
import type { Plugin } from 'vite'

const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * Vite plugin that scans public/models/*.gcaproj at build time
 * and generates models/index.json with card metadata extracted from each model.
 * Runs on both dev server start and production build.
 */
function modelsLibraryPlugin(): Plugin {
  const modelsDir = resolve(__dirname, 'public/models');

  // Regenerated from each .gcaproj's embedded `properties.thumbnail` data URL
  // on every dev start / build. Clean up stale ones so removed thumbnails
  // don't linger as orphan files.
  function cleanThumbnails(dir: string): void {
    if (!existsSync(dir)) return;
    for (const f of readdirSync(dir)) {
      if (/\.thumb\.(png|jpe?g|gif|webp|webm)$/i.test(f)) {
        try { unlinkSync(join(dir, f)); } catch { /* ok */ }
      }
    }
  }

  function extractThumbnail(file: string, dataUrl: unknown, outDir: string): string | null {
    if (typeof dataUrl !== 'string') return null;
    // `video/webm` is accepted alongside the still-image types — the simulator
    // records WebM, so a recording is a natural thumbnail. NB `.webp` (still)
    // and `.webm` (clip) differ only in the last character.
    const m = /^data:((?:image\/(?:png|jpeg|gif|webp))|video\/webm);base64,(.+)$/i.exec(dataUrl);
    if (!m) return null;
    const mime = (m[1] || '').toLowerCase();
    const payload = m[2] || '';
    if (!mime || !payload) return null;
    const ext = mime === 'image/png' ? '.png'
              : mime === 'image/jpeg' ? '.jpg'
              : mime === 'image/gif' ? '.gif'
              : mime === 'video/webm' ? '.webm'
              : '.webp';
    const sidecar = `${file}.thumb${ext}`;
    try {
      writeFileSync(join(outDir, sidecar), Buffer.from(payload, 'base64'));
      return sidecar;
    } catch {
      return null;
    }
  }

  /**
   * The picture a library CARD shows: one small still per model, so that opening
   * the Library loads ~280 KB and not the ~19 MB of animated thumbnails (those
   * load one by one, when a preview opens).
   *
   *  - The LAST frame: a run usually starts from an empty or random board.
   *  - Small boards are enlarged by a WHOLE factor with nearest-neighbour. The
   *    browser then only ever scales DOWN, which keeps cells even and sharp.
   *  - Lossless or quality 82, whichever is smaller (flat cells compress better
   *    lossless, maps and shaded 3D pictures do not).
   *
   * The name ends in `.thumb.webp` on purpose: the clean-up above, .gitignore and
   * both PWA rules already match it. A WebM clip gives no still (sharp reads no
   * video): the card then shows the clip's first frame.
   */
  const STILL_EDGE = 600;
  async function makeStill(file: string, thumbnail: string, outDir: string): Promise<Record<string, unknown>> {
    if (thumbnail.endsWith('.webm')) return {};
    try {
      // Imported here: the viewer build shares this config and needs no sharp.
      const { default: sharp } = await import('sharp');
      const src = join(outDir, thumbnail);
      const pages = (await sharp(src).metadata()).pages ?? 1;
      const { data, info } = await sharp(src, { page: pages - 1 })
        .flatten({ background: '#000' }).raw().toBuffer({ resolveWithObject: true });
      const { width: w, height: h, channels } = info;

      // How much of the edge has ONE colour (5 bits per channel)? A picture on a
      // flat ground is shown whole on that colour; one that fills its edges is cropped.
      const seen = new Map<number, { n: number; hex: string }>();
      let total = 0;
      const look = (x: number, y: number) => {
        const o = (y * w + x) * channels;
        const [cr, cg, cb] = [data[o] ?? 0, data[o + 1] ?? 0, data[o + 2] ?? 0];
        const key = ((cr >> 3) << 10) | ((cg >> 3) << 5) | (cb >> 3);
        const e = seen.get(key) ?? { n: 0, hex: `#${[cr, cg, cb].map(v => v.toString(16).padStart(2, '0')).join('')}` };
        e.n++; total++;
        seen.set(key, e);
      };
      for (let x = 0; x < w; x++) { look(x, 0); look(x, h - 1); }
      for (let y = 0; y < h; y++) { look(0, y); look(w - 1, y); }
      const ground = [...seen.values()].sort((a, b) => b.n - a.n)[0];
      const flat = !!ground && ground.n / total >= 0.97;
      // Cropping a very tall or very wide board would hide nearly all of it.
      const extreme = w / h < 0.6 || w / h > 2.8;

      const factor = Math.max(1, Math.round(STILL_EDGE / Math.max(w, h)));
      const sized = () => {
        const img = sharp(data, { raw: { width: w, height: h, channels } });
        return Math.max(w, h) > STILL_EDGE
          ? img.resize(STILL_EDGE, STILL_EDGE, { fit: 'inside' })
          : img.resize(w * factor, h * factor, { kernel: 'nearest' });
      };
      const [lossless, lossy] = await Promise.all([
        sized().webp({ lossless: true, effort: 6 }).toBuffer(),
        sized().webp({ quality: 82, effort: 6 }).toBuffer(),
      ]);
      const still = `${file}.still.thumb.webp`;
      writeFileSync(join(outDir, still), lossless.length <= lossy.length * 1.3 ? lossless : lossy);
      return {
        still,
        ...(flat || extreme ? { stillWhole: true } : {}),
        ...(flat ? { stillFill: ground.hex } : {}),
      };
    } catch (err) {
      console.warn(`[models-library-index] no card picture for ${file}:`, err);
      return {};
    }
  }

  async function generateIndex(outDir: string): Promise<void> {
    if (!existsSync(modelsDir)) return;
    const outModelsDir = join(outDir, 'models');
    if (!existsSync(outModelsDir)) mkdirSync(outModelsDir, { recursive: true });
    cleanThumbnails(outModelsDir);

    const files = readdirSync(modelsDir).filter((f: string) => f.endsWith('.gcaproj'));
    const entries = (await Promise.all(files.map(async (file: string) => {
      try {
        const raw = readFileSync(join(modelsDir, file), 'utf-8');
        const model = JSON.parse(raw);
        const props = model.properties || {};
        const thumbnail = extractThumbnail(file, props.thumbnail, outModelsDir);
        // 3D iff the model USES the depth axis (mirrors is3dModel in the app —
        // a 1-layer "3d" file runs the 2D fast path, so it lists as 2D here too).
        const is3d = props.dimension === '3d' && (props.gridDepth ?? 1) > 1;
        // Topology layers (mirrors CAModel.topologyMode defaults: absent →
        // gridCells on, agents off). A model can have BOTH — the library's
        // CA Grid / Agents quick filters are independent toggles, not a radio.
        const topo = model.topologyMode || {};
        return {
          id: file.replace('.gcaproj', ''),
          name: props.name || file,
          author: props.author || '',
          modelAuthor: props.modelAuthor || '',
          description: props.description || '',
          file,
          tags: props.tags || [],
          gridSize: `${props.gridWidth || '?'}x${props.gridHeight || '?'}${is3d ? `x${props.gridDepth}` : ''}`,
          dimension: is3d ? '3d' : '2d',
          hasGrid: topo.gridCells !== false,
          hasAgents: topo.agents === true,
          // AUTHORED creation date (`YYYY-MM-DD`) from properties.createdDate —
          // powers the library's Newest/Oldest sort + the card date stamp.
          // Deliberately NOT the file's mtime (nor birthtime): both churn on
          // every build / checkout, so a derived date said "when this working
          // copy was written", never "when the model was made". Absent → the
          // key is omitted and the card shows no date at all.
          ...(/^\d{4}-\d{2}-\d{2}$/.test(props.createdDate) ? { createdDate: props.createdDate } : {}),
          ...(thumbnail ? { thumbnail, ...(await makeStill(file, thumbnail, outModelsDir)) } : {}),
        };
      } catch {
        return null;
      }
    }))).filter(e => e !== null);

    // Alphabetical by display name (case-insensitive) so the library card order
    // stays stable across recompiles + model edits, instead of tracking the
    // filesystem's arbitrary readdir order.
    entries.sort((a, b) =>
      String(a.name).localeCompare(String(b.name), undefined, { sensitivity: 'base' })
    );

    writeFileSync(join(outModelsDir, 'index.json'), JSON.stringify(entries, null, 2));
  }

  return {
    name: 'models-library-index',

    // Dev server: generate into public/ so Vite serves it. HERE and not in
    // configureServer: by then Vite has listed what is in public/, and answers a
    // file it did not see with the app's page (200, text/html). A first start then
    // had 2 of its 26 card pictures.
    async config(_config, { command, isPreview }) {
      if (command === 'serve' && !isPreview) await generateIndex(resolve(__dirname, 'public'));
    },

    // Production build: generate into dist/ after files are copied
    async closeBundle() {
      await generateIndex(resolve(__dirname, 'dist'));
    },
  };
}

/**
 * Vite plugin that scans public/macros/*.gcamacro at build time and generates
 * macros/index.json with metadata for the Modeler palette's Default Macros section.
 * Each .gcamacro file is JSON: { schemaVersion, name, description?, macroDef }.
 */
function macrosLibraryPlugin(): Plugin {
  const macrosDir = resolve(__dirname, 'public/macros');

  function generateIndex(outDir: string): void {
    if (!existsSync(macrosDir)) return;
    const files = readdirSync(macrosDir).filter((f: string) => f.endsWith('.gcamacro'));
    const entries = files.map((file: string) => {
      try {
        const raw = readFileSync(join(macrosDir, file), 'utf-8');
        const parsed = JSON.parse(raw);
        return {
          key: file.replace('.gcamacro', ''),
          name: parsed.name || file,
          description: parsed.description || '',
          file,
        };
      } catch {
        return null;
      }
    }).filter(Boolean);

    const outMacrosDir = join(outDir, 'macros');
    if (!existsSync(outMacrosDir)) mkdirSync(outMacrosDir, { recursive: true });
    writeFileSync(join(outMacrosDir, 'index.json'), JSON.stringify(entries, null, 2));
  }

  return {
    name: 'macros-library-index',
    // Before Vite lists what is in public/, as for the models above.
    config(_config, { command, isPreview }) {
      if (command === 'serve' && !isPreview) generateIndex(resolve(__dirname, 'public'));
    },
    closeBundle() {
      generateIndex(resolve(__dirname, 'dist'));
    },
  };
}

// Web App Manifest, built from the active base path so start_url / scope / id
// and icon srcs are correct under the GitHub Pages '/GenesisCA/' subpath (and
// '/' in dev or inside the Tauri native shell). See IMPACT_MAP_PWA_INSTALL.md.
function buildManifest(base: string) {
  return {
    name: 'GenesisCA',
    short_name: 'GenesisCA',
    description: 'Free integrated development environment (IDE) for code-free modeling and simulation of cellular automata, agents and emergent complex systems, in 2D and 3D',
    id: base,
    start_url: base,
    scope: base,
    // Standard standalone PWA: own window + icon, no tabs/address bar, but the
    // browser keeps a thin title bar. (window-controls-overlay was evaluated and
    // dropped — it can't auto-hide that title bar; it only adds a per-user
    // "hide title bar" toggle, which fails the zero-effort bar. The clean,
    // toggle-free native header is the Tauri build instead.)
    display: 'standalone' as const,
    orientation: 'any' as const,
    background_color: '#0c0d10', // Nocturne --color-bg-app (no white splash flash)
    theme_color: '#e8a13a',      // Nocturne --color-accent
    icons: [
      { src: `${base}pwa-192x192.png`, sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: `${base}pwa-512x512.png`, sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: `${base}maskable-icon-512x512.png`, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    // Register GenesisCA as the OS handler for .gcaproj so double-clicking a
    // project file launches the installed PWA and loads it (File Handling API —
    // Chromium desktop + installed PWA only; a one-time permission prompt on
    // first use). The launchQueue consumer in App.tsx receives the opened file.
    file_handlers: [
      { action: base, accept: { 'application/x-genesisca-project': ['.gcaproj'] } },
    ],
  };
}

export default defineConfig(({ command, mode }) => {
  // ── PRESENTATION VIEWER build (`vite build --mode viewer`) ──────────────
  // A separate, tiny build that produces ONE fully-inlined self-contained HTML
  // (the "viewer template") shipped with the app + fetched at export time.
  // Entry = viewer.html (mounts only SimulatorView); NO PWA / models / macros
  // plugins (a viewer needs none and must never register a service worker).
  // The sim worker is inlined via a resolve.alias that swaps createSimWorker
  // for its `?worker&inline` variant. See IMPACT_MAP_PRESENTATION_EXPORT.md.
  if (mode === 'viewer') {
    return {
      base: './', // relative asset URLs so the file opens from file://
      plugins: [react(), viteSingleFile()],
      resolve: {
        alias: [
          // Match the WHOLE relative specifier (a regex replaces only the
          // matched substring, so anchoring both ends avoids mangling the
          // leading "./" into the absolute replacement path).
          {
            find: /^\.\/createSimWorker$/,
            replacement: resolve(__dirname, 'src/simulator/createSimWorker.inline.ts'),
          },
          {
            find: /^\.\/createExportWorker$/,
            replacement: resolve(__dirname, 'src/simulator/createExportWorker.inline.ts'),
          },
          // Keep geotiff.js OUT of the viewer entirely. viteSingleFile sets
          // `inlineDynamicImports`, so the lazy `import('geotiff')` would NOT be
          // a separate chunk here — it would be folded into the one HTML file and
          // every exported presentation would carry the whole library (geotiff +
          // pako + lerc + zstddec + float16 + …). The stub also flips
          // GEOTIFF_SUPPORTED to false, so the viewer offers no control it cannot
          // honour. Anchor BOTH ends of the regex (see the note above).
          {
            find: /^\.\/geotiffLoader$/,
            replacement: resolve(__dirname, 'src/simulator/geotiffLoader.viewer.ts'),
          },
        ],
      },
      build: {
        outDir: 'dist-viewer',
        emptyOutDir: true,
        // Emit ONE HTML with everything inlined; keep it uncompressed-legible.
        assetsInlineLimit: Infinity,
        chunkSizeWarningLimit: 20000,
        rollupOptions: { input: resolve(__dirname, 'viewer.html') },
      },
    };
  }

  // The production site is served at the ROOT of the custom domain
  // (https://genesisca.online/, pinned by public/CNAME), so the deploy now builds
  // with base '/' — the same as `npm run dev`, local `build` + `preview`, and the
  // Tauri native shell. GHPAGES is an opt-in fallback: set it to rebuild under the
  // '/GenesisCA/' subpath ONLY if the custom domain is removed and the bare
  // github.io project URL (rff255.github.io/GenesisCA/) is used directly.
  const base = process.env.GHPAGES ? '/GenesisCA/' : '/';
  // Under `vite dev` the network comes first, the cache only offline: these files
  // change while the app is developed, and the dev server answers a missing one with
  // a page, which 'CacheFirst' would keep in the place of the picture for 30 days.
  const cached = (inBuild: 'StaleWhileRevalidate' | 'CacheFirst') => (command === 'build' ? inBuild : 'NetworkFirst');

  return {
    base,
    plugins: [
      react(),
      modelsLibraryPlugin(),
      macrosLibraryPlugin(),
      // Keep VitePWA LAST: the library plugins generate models/macros index.json
      // + thumbnails in closeBundle(); the SW precache glob must run after them.
      VitePWA({
        // USER-CONFIRMED update — 'prompt', NOT 'autoUpdate'. 'autoUpdate'
        // (skipWaiting + clientsClaim + a `controlling` → window.location.reload)
        // force-reloads EVERY open tab the moment a new deploy's SW activates in
        // the background — a few seconds after load — which wipes whatever the
        // user was doing (open model, mid-simulation). Since Pages redeploys on
        // every push to master, users hit that constantly. 'prompt' installs the
        // new SW but leaves it WAITING (no skipWaiting) until the USER asks for
        // it: App.tsx's onNeedRefresh shows a dismissible "new version" banner
        // whose Update button calls updateSW(true) (skipWaiting + reload). So a
        // reload only ever happens on an explicit click; declining leaves the
        // waiting SW to apply on the next natural launch.
        registerType: 'prompt',
        manifest: buildManifest(base),
        includeAssets: ['favicon.ico', 'apple-touch-icon-180x180.png', 'icon.svg'],
        workbox: {
          // Overriding globPatterns REPLACES Workbox's default (**/*.{js,css,html}),
          // so re-list the shell + worker/wasm/icons AND the WHOLE library —
          // index, model .gcaproj files, macros, thumbnails. The app must be
          // FULLY usable with no network on its FIRST launch: the reported bug
          // was an installed PWA on a plane that couldn't open a library model
          // because the model had never been fetched, so nothing had runtime-
          // cached it. The runtime rules below are kept as a revalidating
          // fallback (and for anything added post-install), not as the offline
          // mechanism. `.html` covers viewer-template.html (the presentation
          // export's fetch target), so that stays offline-safe too.
          globPatterns: [
            '**/*.{js,css,html,ico,png,svg,woff2,wasm}',
            // Library files exist only in the BUILD output (dist/), not dev-dist,
            // so precache them only for the build — otherwise Workbox warns they
            // match nothing during `vite dev`.
            ...(command === 'build'
              ? [
                  'models/index.json',
                  'models/*.gcaproj',
                  'models/*.thumb.{gif,png,jpg,jpeg,webp,webm}',
                  'macros/index.json',
                  'macros/*.gcamacro',
                  'help/*.webp',
                ]
              : []),
          ],
          navigateFallback: `${base}index.html`,
          // A build-time GUARD, not a filter: Workbox ERRORS on a glob-matched
          // file above this, it does NOT silently drop it — which is exactly what
          // we want if a future model outgrows the budget (fix the model or raise
          // this deliberately; never let a model fall out of the offline set).
          // Largest shipped asset today: a ~3.3 MB model + the ~2.2 MB
          // viewer-template. 20 MB leaves real headroom for a big saved sim-state.
          maximumFileSizeToCacheInBytes: 20 * 1024 * 1024,
          runtimeCaching: [
            {
              urlPattern: ({ url }: { url: URL }) =>
                url.pathname.endsWith('/models/index.json') || url.pathname.endsWith('/macros/index.json'),
              handler: cached('StaleWhileRevalidate'),
              options: { cacheName: 'gca-index' },
            },
            {
              urlPattern: ({ url }: { url: URL }) =>
                url.pathname.endsWith('.gcaproj') || url.pathname.endsWith('.gcamacro'),
              handler: cached('StaleWhileRevalidate'),
              options: { cacheName: 'gca-models' },
            },
            {
              urlPattern: ({ url }: { url: URL }) => /\.thumb\.(gif|png|jpe?g|webp|webm)$/.test(url.pathname),
              handler: cached('CacheFirst'),
              options: {
                cacheName: 'gca-thumbnails',
                expiration: { maxEntries: 200, maxAgeSeconds: 60 * 60 * 24 * 30 },
              },
            },
          ],
        },
        // Run the SW under `vite dev` too, so you can install + test the PWA
        // (offline, the install button, the WCO header) straight from
        // `npm run dev` at http://localhost:5173/ — no build/preview needed. The
        // library globs above are build-only, so dev emits no Workbox warnings.
        devOptions: { enabled: true, type: 'module' },
      }),
    ],
  };
})
