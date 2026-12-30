import { forest } from '../models.mjs';

const SIM = 'src/simulator/SimulatorView.tsx';

/** A blank board of cells that are off or on, `w` × `h`, in the Simulator with the manual brush set to on. */
export async function board(app, w, h, random) {
  await app.load(await app.make(['/src/model/defaultModel.ts', '/src/help/topics/start.tsx', '/src/help/examples.ts'], (base, page, make, w, h, random) => {
    let { model, nodes, edges } = page.life;
    if (random) { // about a third of the cells live at the start
      const more = make.example({ height: 1, model, nodes: {
        init: [0, 400, 'gridInit'], many: [220, 400, 'loop', { mode: 'count', _port_count: String(Math.round(w * h * 0.35)) }],
        x: [220, 520, 'getRandom', { randomType: 'integer', _port_min: '0', _port_max: String(w - 1) }],
        y: [220, 660, 'getRandom', { randomType: 'integer', _port_min: '0', _port_max: String(h - 1) }],
        put: [500, 400, 'setCellAtPosition', { attributeId: 'alive', _port_value: 'true' }],
      }, wires: 'init.do > many.do, many.body > put.do, x.value > put.x, y.value > put.y' });
      nodes = [...nodes, ...more.nodes];
      edges = [...edges, ...more.edges.map(e => ({ ...e, id: `r${e.id}` }))];
    }
    return { ...structuredClone(base.EMPTY_MODEL), ...structuredClone(model), graphNodes: nodes, graphEdges: edges,
      properties: { ...base.EMPTY_MODEL.properties, name: 'My first model', gridWidth: w, gridHeight: h } };
  }, w, h, !!random));
  await app.mode('Simulator');
  await app.sleep(500);
  await app.eval(() => {
    const e = [...document.querySelectorAll('select')].find(s => [...s.options].some(o => o.textContent === 'True'));
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(e, [...e.options].find(o => o.textContent === 'True').value);
    e.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

/** Writes a number into the field beside `label`. */
export const number = (app, label, value) => app.eval((label, value) => {
  const row = [...document.querySelectorAll('span,label')].filter(e => e.textContent.trim() === label && e.getBoundingClientRect().x > 700).pop();
  const input = row.parentElement.querySelector('input') ?? row.nextElementSibling;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, String(value));
  input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new Event('change', { bubbles: true })); input.blur();
}, label, value);

export default [
  {
    id: 'simulator', shows: [SIM, 'src/simulator/SimulatorView.module.css', 'src/simulator/IndicatorDisplay.tsx'], size: [1300, 760],
    async run(app) {
      await app.load(await forest(app, 'colors'));
      await app.mode('Simulator');
      await app.sleep(500);
      await app.seed();
      await app.move({ x: 700, y: 300 });
      await app.steps(45);
      return 'css:body';
    },
  },
  {
    id: 'inspect', clip: true, shows: ['src/simulator/InspectCellPopover.tsx'], size: [1240, 720],
    async run(app) {
      await app.load(await forest(app, 'colors'));
      await app.mode('Simulator');
      await app.sleep(500);
      await app.seed();
      await app.move({ x: 700, y: 300 });
      await app.steps(20);
      for (let i = 0; i < 9; i++) await app.wheel({ x: 640, y: 330 }, -240);
      await app.sleep(300);
      await app.record({ x: 330, y: 100, w: 620, h: 420 });
      await app.say('Shift + click');
      await app.click({ x: 560, y: 380 }, { modifiers: 8 });
      await app.say('');
      await app.hold(1000);
      await app.move({ x: 600, y: 480 });
      await app.steps(16, 260);
      await app.hold(900);
    },
  },
  {
    id: 'paint', clip: true, shows: [SIM, 'src/simulator/ManualBrushPanel.tsx'], size: [1240, 720],
    async run(app) {
      await board(app, 64, 40);
      await app.record({ x: 200, y: 40, w: 1040, h: 600 });
      await number(app, 'W', 3); await number(app, 'H', 3);
      await app.say('Rectangle');
      await app.drag({ x: 330, y: 240 }, { x: 560, y: 210 });
      await app.say('Circle');
      await app.click('css:button[title^="Circle brush"]');
      await number(app, 'R', 5).catch(() => {});
      await app.click({ x: 720, y: 240 });
      await app.say('Ring');
      await app.click('css:button[title^="Ring brush"]');
      await app.click({ x: 440, y: 420 });
      await app.say('Line: both ends');
      await app.click('css:button[title^="Line"]');
      await app.click({ x: 620, y: 460 });
      await app.click({ x: 860, y: 360 });
      await app.say('');
      await app.hold(1800);
    },
  },
  {
    id: 'image-import', shows: ['src/simulator/ImageMappingDialog.tsx'], size: [1240, 820],
    async run(app) {
      await board(app, 64, 40);
      const picture = await app.eval(() => {
        const c = Object.assign(document.createElement('canvas'), { width: 640, height: 400 }), g = c.getContext('2d');
        g.fillStyle = '#10141c'; g.fillRect(0, 0, 640, 400);
        g.fillStyle = '#f4f1e8'; g.font = 'bold 190px sans-serif'; g.textAlign = 'center'; g.fillText('LIFE', 320, 270);
        return c.toDataURL('image/png');
      });
      await app.drop('life.png', picture);
      await app.until(() => /Map Image to Cells/.test(document.body.textContent));
      await app.sleep(700);
      return 'css:div[style*="9000"] > div';
    },
  },
  {
    id: 'capture', shows: [SIM], size: [1240, 720],
    async run(app) {
      await app.load(await forest(app, 'colors'));
      await app.mode('Simulator');
      await app.sleep(500);
      await app.seed();
      await app.move({ x: 700, y: 300 });
      await app.steps(30);
      await app.move('css:button[title^="Capture settings"]'); // it opens by itself
      await app.sleep(400);
      return { x: 560, y: 330, w: 480, h: 380 };
    },
  },
  {
    id: 'mesh', shows: ['src/simulator/MeshExportDialog.tsx'], size: [1240, 820],
    async run(app) {
      await app.load('Life3D');
      await app.mode('Simulator');
      await app.sleep(500);
      await app.seed();
      await app.click('css:button[title^="Reset (Esc)"]'); // a new random board, now with the seed
      await app.sleep(400);
      await app.steps(3);
      await app.move('css:button[title^="Export State"]');
      await app.sleep(200);
      await app.click('Export mesh (.glb)…');
      await app.until(() => /File\s*[\d.]+ KB/.test(document.querySelector('[data-capture-review]')?.innerText ?? ''));
      await app.sleep(400);
      return 'css:[data-capture-review] > div';
    },
  },
  {
    id: 'csv', shows: ['src/simulator/CsvImportDialog.tsx'], size: [1240, 820],
    async run(app) {
      await board(app, 64, 40);
      await app.drop('board.csv', ['0,0,1,0,0,0,1,1', '1,0,1,0,0,1,1,0', '0,1,1,0,0,0,1,0', '0,0,0,0,0,0,0,0', '0,0,0,1,1,1,0,0'].join('\n'));
      await app.until(() => /Import CSV/.test(document.body.textContent) && /delimiter/i.test(document.body.textContent));
      await app.sleep(600);
      return 'css:div[style*="9000"] > div';
    },
  },
  {
    id: 'map', shows: [SIM], size: [1240, 760],
    async run(app) {
      await app.load('Wildfire - Sierra Nevada');
      await app.mode('Simulator');
      await app.sleep(1200);
      await app.seed();
      await app.move({ x: 700, y: 300 });
      await app.eval(() => { const m = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Fire brush'); if (m) m.click(); });
      await app.click({ x: 560, y: 560 }); // sets it on fire
      await app.click({ x: 640, y: 480 });
      await app.steps(70);
      await app.move({ x: 900, y: 100 });
      await app.sleep(400);
      return { x: 200, y: 36, w: 830, h: 720 };
    },
  },
  {
    id: 'live-edit', clip: true, shows: ['src/live/LiveSplitter.tsx', 'src/simulator/SimulatorView.tsx', 'src/modeler/vpl/CaNode.tsx'], size: [1300, 640],
    async run(app) {
      await board(app, 80, 80, true);
      await app.mode('Live');
      await app.sleep(800);
      const at = await app.box('Logical Expression', 'css:.react-flow__viewport');
      for (let i = 0; i < 3; i++) await app.wheel({ x: at.x, y: at.y + 10 }, -200);
      await app.seed();
      const simulation = { x: 960, y: 330 };
      await app.click('css:button[title^="Reset"]');
      await app.move(simulation);
      await app.steps(12);
      await app.record('css:main');
      await app.steps(8, 220);
      await app.click('Edit expression');
      await app.hold(400);
      await app.say('Change the rule');
      await app.click('css:.react-flow__node textarea');
      await app.key('Ctrl+End');
      await app.type(' or n == 2');
      await app.say('');
      await app.hold(900);
      await app.eval(() => document.activeElement?.blur()); // or the keys stay with the text
      await app.move(simulation);
      await app.steps(16, 220);
      await app.hold(1200);
    },
  },
  {
    id: 'three-d', clip: true, shows: ['src/simulator/render/gl3d.ts', SIM], size: [1240, 720],
    async run(app) {
      await app.load('Life3D');
      await app.mode('Simulator');
      await app.sleep(1000);
      await app.seed();
      await app.move({ x: 600, y: 420 });
      await app.steps(1);
      await app.record({ x: 200, y: 40, w: 850, h: 640 });
      await app.say('Middle button: turn');
      await app.drag({ x: 480, y: 400 }, { x: 740, y: 410 }, { button: 'middle' });
      await app.say('');
      await app.click('Clip interval (see inside)');
      await app.hold(500);
      const far = await app.box('css:[title^="Far bound"]'), near = await app.box('css:[title^="Near bound"]');
      await app.drag(near, { x: (near.x + far.x + far.w) / 2, y: near.y + near.h / 2 });
      await app.hold(1600);
    },
  },
  {
    id: 'three-d-paint', shows: ['src/simulator/render/gl3d.ts', SIM], size: [1240, 720],
    async run(app) {
      await app.load('Life3D');
      await app.mode('Simulator');
      await app.sleep(1000);
      await app.seed();
      await app.move({ x: 600, y: 420 });
      await app.steps(12);
      await app.click('Brush plane');
      await app.sleep(300);
      const slider = await app.eval(() => { const z = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Z').getBoundingClientRect(); const r = [...document.querySelectorAll('input[type=range]')].map(e => e.getBoundingClientRect()).find(r => r.y > z.y && r.y < z.y + 40); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
      await app.click(slider);
      await app.click('css:button[title^="Circle brush"]');
      await number(app, 'R', 5).catch(() => {});
      await app.move({ x: 620, y: 400 });
      await app.sleep(300);
      return { x: 200, y: 40, w: 850, h: 640 };
    },
  },
  {
    id: 'trace', clip: true, shows: ['src/trace/TracePanel.tsx', 'src/simulator/InspectCellPopover.tsx', 'src/modeler/vpl/CaNode.tsx'], size: [1300, 760],
    async run(app) {
      await board(app, 40, 40, true);
      await app.mode('Live');
      await app.sleep(800);
      await app.seed();
      await app.click('css:button[title^="Reset"]');
      await app.move({ x: 960, y: 330 });
      await app.steps(8);
      await app.record('css:main');
      await app.say('Shift + click');
      await app.click({ x: 930, y: 300 }, { modifiers: 8 });
      await app.say('');
      await app.hold(400);
      await app.click('Trace');
      await app.sleep(500);
      await app.hold(1500);
      await app.say('What did it count?');
      await app.move('Count Matching', { root: 'css:.react-flow__viewport' });
      await app.sleep(700);
      await app.hold(2000);
      await app.say('One generation');
      for (let i = 0; i < 3; i++) { await app.click('css:button[title^="Step one generation"]'); await app.sleep(300); await app.hold(900); }
      await app.say('');
      await app.hold(1500);
    },
  },
];
