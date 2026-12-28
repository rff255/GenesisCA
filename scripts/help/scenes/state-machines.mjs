import { forest, openDiagramOf, wolves } from '../models.mjs';

const EDITOR = ['src/modeler/stateMachine/StateDiagramCanvas.tsx', 'src/modeler/stateMachine/StateDiagram.module.css', 'src/modeler/stateMachine/StateDiagramEditor.tsx'];
const PANEL = ['src/modeler/stateMachine/DiagramPanel.tsx', 'src/modeler/stateMachine/FormulaEditor.tsx'];
const CANVAS = 'css:[class*=_canvas_]:has(> .react-flow .react-flow__viewport)';

/** The box of a state or group on the diagram. */
const box = (app, name) => app.until(n => {
  const e = [...document.querySelectorAll('.react-flow__node-state, .react-flow__node-stateGroup')].find(x => x.textContent.includes(n));
  const r = e?.getBoundingClientRect();
  return r && { x: r.x, y: r.y, w: r.width, h: r.height };
}, name);
/** A place on its edge: arrows are pulled from there. */
const edge = async (app, name, side) => {
  const b = await box(app, name);
  return { left: { x: b.x + 2, y: b.y + b.h / 2 }, right: { x: b.x + b.w - 2, y: b.y + b.h / 2 }, top: { x: b.x + b.w / 2, y: b.y + 2 }, bottom: { x: b.x + b.w / 2, y: b.y + b.h - 2 } }[side];
};
/** The diagram alone, without the side panels, everything in view. */
async function onlyDiagram(app, model, name) {
  await app.load(model);
  await app.mode('Modeler');
  await openDiagramOf(app, name);
  await app.click('css:button[title="Close panel"]');
  if (await app.has('css:button[title="Close panel"]')) await app.click('css:button[title="Close panel"]');
  await app.click('Fit');
  await app.sleep(400);
}
/** The part of the canvas around these boxes. */
async function around(app, names, { l = 60, t = 60, r = 60, b = 60 } = {}) {
  const all = await Promise.all(names.map(n => box(app, n)));
  const x = Math.min(...all.map(q => q.x)) - l, y = Math.min(...all.map(q => q.y)) - t;
  return { x, y, w: Math.max(...all.map(q => q.x + q.w)) + r - x, h: Math.max(...all.map(q => q.y + q.h)) + b - y };
}

export default [
  {
    id: 'sm-overview', shows: [...EDITOR, 'public/models/Kelp War - State Machine.gcaproj'], size: [1160, 800],
    async run(app) {
      await onlyDiagram(app, 'Kelp War - State Machine', 'State');
      return CANVAS;
    },
  },
  {
    id: 'sm-draw', clip: true, shows: EDITOR,
    async run(app) {
      await onlyDiagram(app, await forest(app, 'two'), 'Land');
      const area = await around(app, ['Tree', 'Fire'], { l: 90, r: 90, t: 70, b: 260 });
      await app.record(area);
      const fire = await box(app, 'Fire');
      await app.say('Double-click: a new state');
      await app.click({ x: area.x + area.w / 2, y: fire.y + 200 }, { count: 2 });
      await app.type('Ash');
      await app.key('Enter');
      await app.hold(500);
      await app.say('Drag from an edge: an arrow');
      await app.drag(await edge(app, 'Fire', 'bottom'), await box(app, 'Ash'));
      await app.hold(600);
      await app.drag(await edge(app, 'Ash', 'left'), await box(app, 'Tree'));
      await app.hold(400);
      await app.drag(await edge(app, 'Tree', 'right'), await box(app, 'Fire'));
      await app.say('');
      await app.move({ x: area.x + area.w - 30, y: area.y + area.h - 40 });
      await app.hold(2200);
    },
  },
  {
    id: 'sm-group', clip: true, shows: EDITOR,
    async run(app) {
      await onlyDiagram(app, await wolves(app), 'Wolf');
      const area = await around(app, ['Sleeps', 'Hunts', 'Eats', 'Flees'], { l: 60, r: 60, t: 90, b: 50 });
      await app.record(area);
      await app.say('A group of states');
      await app.drag(await box(app, 'Eats'), { ...(await box(app, 'Hunts')) }, { z: { dy: 90 } });
      await app.hold(500);
      await app.say('One arrow for all of them');
      const awake = await box(app, 'Awake');
      await app.drag({ x: awake.x + awake.w - 2, y: awake.y + awake.h / 2 }, await box(app, 'Flees'));
      await app.say('');
      await app.hold(2200);
    },
  },
  {
    id: 'sm-formula', shows: PANEL, size: [1080, 740],
    async run(app) {
      await app.load(await forest(app, 'colors'));
      await app.mode('Modeler');
      await openDiagramOf(app, 'Land');
      await app.click('css:button[title="Close panel"]');
      await app.click('Fit');
      await app.sleep(300);
      await app.click('burning >= 1 or luck');
      await app.sleep(400);
      await app.click('burning', { root: 'css:[class*=panelShellRight]' });
      await app.click('Fit');
      await app.sleep(500);
      return 'css:main';
    },
  },
  {
    id: 'sm-live', shows: ['src/modeler/stateMachine/liveDiagram.tsx', ...EDITOR], size: [1300, 640], clip: true,
    async run(app) {
      await app.load(await forest(app, 'colors'));
      await app.mode('Modeler');
      await openDiagramOf(app, 'Land');
      await app.mode('Live');
      await app.sleep(800);
      await app.click('Fit');
      await app.eval(() => document.activeElement?.blur());
      await app.seed();
      await app.move({ x: 980, y: 300 }); // Space then steps the run, and adds no node
      await app.steps(20);
      await app.record('css:main');
      await app.point(false);
      await app.steps(14, 220);
      await app.hold(900);
    },
  },
];
