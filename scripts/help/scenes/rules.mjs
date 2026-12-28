import { example } from '../models.mjs';
import { panel } from '../panels.mjs';

const EDITOR = ['src/modeler/vpl/GraphEditor.tsx', 'src/modeler/vpl/CaNode.tsx', 'src/modeler/vpl/GraphEditor.module.css'];

/** The graph alone, as large as the window allows. */
async function graph(app, model) {
  await app.load(model);
  await app.mode('Modeler');
  for (let i = 0; i < 2; i++) if (await app.has('css:button[title="Close panel"]')) await app.click('css:button[title="Close panel"]');
  await app.click('css:.react-flow__controls-fitview');
  await app.sleep(500);
}
/** A node, by the id it has in the example. */
const node = (app, id) => app.box(`css:.react-flow__node[data-id="${id}"]`);
/** The port of a node that has no wire yet, or the first of its side. */
const port = (app, id, side, name) => app.box(`css:.react-flow__node[data-id="${id}"] .react-flow__handle.${side}${name ? `[data-handleid$="_${name}"]` : ''}`);
const wire = (app, id) => app.until(id => {
  const p = document.querySelector(`.react-flow__edge[data-id="${id}"] path`);
  if (!p) return null;
  const at = p.getPointAtLength(p.getTotalLength() / 2), m = p.getScreenCTM();
  return { x: at.x * m.a + m.e, y: at.y * m.d + m.f };
}, id);
const CENTER = { x: 450, y: 440 };
/** The middle of the canvas, without the small map and the buttons in its corners. */
const middle = (w, h) => ({ x: 56, y: 190, w: w - 112, h });

/** "Find a place", the part of the moving pattern that chooses a neighbor, packed into a macro. */
async function pack(app) {
  const a = await node(app, 'all'), b = await node(app, 'empty'), c = await node(app, 'any');
  await app.drag({ x: a.x - 14, y: a.y - 14 }, { x: Math.max(c.x + c.w, b.x) + 14, y: Math.max(b.y + b.h, c.y + c.h) + 14 });
  if (app.clip) await app.hold(400);
  await app.click(await node(app, 'free'), { button: 'right' });
  if (app.clip) await app.hold(300);
  await app.click('Create Macro');
  await app.type('Find a place');
  if (app.clip) await app.hold(300);
  await app.key('Enter');
  await app.sleep(300);
}
const macro = app => app.until(() => {
  const r = [...document.querySelectorAll('.react-flow__node')].find(e => e.textContent.includes('Find a place'))?.getBoundingClientRect();
  return r && { x: r.x, y: r.y, w: r.width, h: r.height };
});
/** Its title, without what sits at its sides. */
const title = async app => { const m = await macro(app); return { x: m.x + m.w / 2, y: m.y + 9 }; };

export default [
  {
    id: 'editor-wire', clip: true, shows: EDITOR, size: [900, 860],
    async run(app) {
      await graph(app, await example(app, 'rules', 'randomStart'));
      await app.wheel(CENTER, 240);
      await app.record(middle(900, 480));
      await app.drag(await port(app, 'set', 'source'), { x: 620, y: 540 });
      await app.hold(500);
      await app.type('if');
      await app.hold(500);
      await app.key('Enter');
      await app.hold(1800);
    },
  },
  {
    id: 'editor-insert', clip: true, shows: EDITOR, size: [900, 860],
    async run(app) {
      await graph(app, await example(app, 'rules', 'randomStart', { set: [430, 0] }));
      await app.wheel(CENTER, 120);
      await app.record(middle(900, 480));
      await app.say('Hold');
      await app.move(await wire(app, 'e1'));
      await app.press(true);
      await app.mouse('mousePressed', { button: 'left', buttons: 1, clickCount: 1 });
      await app.frame(650);
      await app.sleep(700);
      await app.press(false);
      await app.mouse('mouseReleased', { button: 'left', clickCount: 1 });
      await app.say('');
      await app.hold(500);
      await app.type('value sw');
      await app.hold(400);
      await app.key('Enter');
      await app.hold(1800);
    },
  },
  {
    id: 'editor-organize', clip: true, shows: [...EDITOR, 'src/modeler/vpl/autoLayout.ts'], size: [1200, 900],
    async run(app) {
      await graph(app, await example(app, 'rules', 'move', { all: [380, 420], free: [40, 330], empty: [620, 60], one: [330, 250], any: [760, 470], step: [0, 0], if: [330, 20], there: [900, 220], here: [620, 300], once: [1100, 60] }));
      await app.record({ x: 56, y: 170, w: 1088, h: 560 });
      await app.click({ x: 260, y: 640 }, { button: 'right' });
      await app.hold(400);
      await app.move('Organize', { root: 'css:[class*=contextMenu]' });
      await app.hold(200);
      await app.click('Compact');
      await app.sleep(400);
      await app.hold(500);
      await app.eval(() => document.querySelector('.react-flow__controls-fitview').click());
      await app.sleep(500);
      await app.hold(2200);
    },
  },
  {
    id: 'macro-create', clip: true, shows: EDITOR, size: [1200, 900],
    async run(app) {
      await graph(app, await example(app, 'rules', 'move'));
      await app.record({ x: 56, y: 40, w: 1088, h: 640 });
      await pack(app);
      await app.hold(1200);
      await app.click(await title(app), { count: 2 });
      await app.sleep(500);
      await app.hold(1800);
      await app.click('Root');
      await app.sleep(300);
      await app.hold(1000);
    },
  },
  {
    id: 'macro-parameters', clip: true, shows: [...EDITOR, 'src/modeler/vpl/explicitControls.ts'], size: [1200, 900],
    async run(app) {
      await graph(app, await example(app, 'rules', 'move'));
      await pack(app);
      await app.click(await title(app), { count: 2 });
      await app.sleep(500);
      await app.record({ x: 56, y: 40, w: 1088, h: 640 });
      await app.click('+ Parameter');
      await app.hold(900);
      await app.click('css:[class*=pickHotspot]');
      await app.hold(900);
      await app.click('Root');
      await app.sleep(300);
      await app.hold(2000);
    },
  },
  {
    id: 'variegated', shows: ['src/modeler/panels/VariegatedCellsPanelContent.tsx'], size: [1200, 1300],
    async run(app) {
      await app.load('Amphiphile');
      await panel(app, 'Variegated');
      await app.click('Amphiphile (X-X-X-Y)');
      await app.sleep(300);
      const from = await app.box('Face Patterns'), to = await app.box('SW');
      return { x: from.x - 8, y: from.y - 8, w: 316, h: to.y + 60 - from.y };
    },
  },
  {
    id: 'lookup-matrix', clip: true, shows: ['src/modeler/panels/LookupTableEditor.tsx'], size: [1200, 1000],
    async run(app) {
      await app.load('Particle Life');
      await panel(app, 'Attributes');
      await app.click('rules', { root: 'css:[class*=panelShell]' });
      await app.sleep(500);
      const square = i => app.eval(i => {
        const r = [...document.querySelectorAll('td > div')].filter(e => e.style.cursor === 'ew-resize')[i].getBoundingClientRect();
        return { x: r.x, y: r.y, w: r.width, h: r.height };
      }, i);
      const all = await square(0), c = await square(8);
      await app.record({ x: all.x - 50, y: all.y - 24, w: 312, h: 260 });
      await app.hold(700);
      await app.drag(c, { x: c.x + 150, y: c.y + c.h / 2 });
      await app.hold(700);
      await app.drag({ x: c.x + 20, y: c.y + c.h / 2 }, { x: c.x - 60, y: c.y + c.h / 2 });
      await app.hold(1400);
    },
  },
];
