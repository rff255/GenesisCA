import { card } from '../models.mjs';
import { panel } from '../panels.mjs';
import { number } from './run.mjs';

const SIM = 'src/simulator/SimulatorView.tsx', RENDER = 'src/simulator/engine/agentWebgpuRuntime.ts', CAPS = 'src/modeler/panels/PropertiesAgentsTab.tsx';

/** A model of the Library in the Simulator, from the same random numbers each time. */
async function run(app, model, steps) {
  await app.load(model);
  await app.mode('Simulator');
  await app.sleep(500);
  await app.seed();
  await app.click('css:button[title^="Reset"]');
  await app.move({ x: 20, y: 500 });
  if (steps) await app.skip(steps);
}
/** The square in which the world is drawn, `size` of it, in the middle. */
const world = size => ({ x: 1200 / 2 - size / 2, y: 36 + (764 - size) / 2, w: size, h: size });
const zoom = async (app, n) => { for (let i = 0; i < n; i++) await app.wheel({ x: 600, y: 400 }, -120); await app.move({ x: 20, y: 500 }); };
/** The pictures of a run, each `gens` generations after the one before. */
const film = async (app, pictures, gens, ms = 120) => { for (let i = 0; i < pictures; i++) { await app.skip(gens); await app.sleep(60); await app.frame(ms); } };
/** An agent near the middle, found by its color: anything lighter than the background. */
const anAgent = app => app.eval(() => {
  const c = [...document.querySelectorAll('canvas')].sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0], r = c.getBoundingClientRect();
  const copy = Object.assign(document.createElement('canvas'), { width: r.width, height: r.height }), g = copy.getContext('2d');
  g.drawImage(c, 0, 0, r.width, r.height);
  const d = g.getImageData(0, 0, copy.width, copy.height).data;
  const lit = (x, y) => { const i = (y * copy.width + x) * 4; return d[i + 3] > 200 && d[i] + d[i + 1] + d[i + 2] > 330; };
  let best = null;
  for (let y = 40; y < copy.height - 200; y += 2) for (let x = 200; x < copy.width - 200; x += 2) {
    const far = Math.hypot(x + r.x - 600, y + r.y - 340);
    if (lit(x, y) && (!best || far < best.far)) best = { x, y, far };
  }
  let n = 0, sx = 0, sy = 0;
  for (let y = best.y - 12; y <= best.y + 12; y++) for (let x = best.x - 12; x <= best.x + 12; x++) if (lit(x, y)) { n++; sx += x; sy += y; }
  return { x: r.x + sx / n, y: r.y + sy / n };
});

export default [
  {
    id: 'agents-boids', clip: true, shows: ['public/models/Boids - Flocking.gcaproj'], size: [1200, 800],
    async run(app) {
      await run(app, 'Boids - Flocking', 0);
      await zoom(app, 3);
      await app.record({ x: 300, y: 200, w: 600, h: 400 });
      await app.point(false);
      await film(app, 26, 14);
      await app.hold(1500);
    },
  },
  {
    id: 'agent-capabilities', shows: [CAPS, 'src/modeler/panels/AgentRulesSection.tsx', 'src/modeler/panels/AgentSettingRows.tsx', 'src/model/archetypes.ts', 'src/model/starterRules.ts'], size: [1200, 1500],
    async run(app) {
      await app.load(await card(app, 'tissue'));
      await panel(app, 'Properties');
      await app.click('Agents', { root: 'css:[class*=anel]' });
      await app.sleep(300);
      const from = await app.box('What your rules use'), to = await app.box('How they move');
      return { x: 44, y: from.y - 14, w: 340, h: to.y - from.y + 4 };
    },
  },
  {
    id: 'agent-vision', shows: [SIM, 'public/models/Boids - Hemifield Vision.gcaproj'], size: [1200, 800],
    async run(app) {
      await run(app, 'Boids - Hemifield Vision', 6);
      await app.eval(() => {
        const s = [...document.querySelectorAll('select')].find(e => [...e.options].some(o => o.value === 'inspected'));
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, 'all');
        s.dispatchEvent(new Event('change', { bubbles: true }));
      });
      await zoom(app, 7);
      await app.sleep(300);
      return { x: 330, y: 200, w: 540, h: 360 };
    },
  },
  {
    id: 'bonds-tissue', clip: true, shows: ['public/models/Morphogenesis - Differential Tissue.gcaproj'], size: [1200, 800],
    async run(app) {
      await run(app, 'Morphogenesis - Differential Tissue', 0);
      await app.click('Outline agents');
      await app.move({ x: 20, y: 500 });
      await app.record(world(480));
      await app.point(false);
      await film(app, 26, 8, 130);
      await app.hold(1800);
    },
  },
  {
    id: 'fields', clip: true, shows: ['public/models/Chemotaxis - Aggregation.gcaproj'], size: [1200, 800],
    async run(app) {
      await run(app, 'Chemotaxis - Aggregation', 0);
      await app.record(world(420));
      await app.point(false);
      await film(app, 26, 50, 130);
      await app.hold(1800);
    },
  },
  {
    id: 'agent-effects', clip: true, shows: [SIM, RENDER], size: [1200, 800],
    async run(app) {
      await run(app, 'Morphogenesis - Differential Tissue', 150);
      await app.click('Show brush cursor');
      await app.record({ x: 340, y: 100, w: 860, h: 560 });
      await app.point(false);
      for (const name of ['Outline agents', 'Glow agents', 'Fuse agents into blobs']) {
        await app.say(name);
        await app.click(name);
        await app.move({ x: 20, y: 500 });
        await app.sleep(400);
        await app.hold(1800);
        if (name[0] !== 'F') await app.click(name); // the last one is what a still shows
      }
      // Off again without a picture of it: the choice stays, and the next scenes have other models.
      await app.eval(() => window.__help.find('Fuse agents into blobs').click());
      await app.eval(() => window.__help.find('Show brush cursor').click());
    },
  },
  {
    id: 'agent-brush', clip: true, shows: [SIM], size: [1200, 800],
    async run(app) {
      await run(app, 'Boids - Flocking', 0);
      await zoom(app, 2);
      await app.click('Clear all agents');
      await number(app, 'Radius', 40);
      await app.sleep(300);
      await app.record({ x: 420, y: 60, w: 780, h: 560 });
      await app.say('Add');
      await app.click({ x: 620, y: 300 });
      await app.sleep(200);
      await app.hold(500);
      await app.say('');
      await app.click('css:button[title^="Pull"]');
      await number(app, 'Radius', 55); await number(app, 'Intensity', 25);
      await app.say('Pull: hold the button');
      const hold = async (at, n) => {
        await app.move(at);
        await app.press(true);
        await app.mouse('mousePressed', { button: 'left', buttons: 1, clickCount: 1 });
        for (let i = 0; i < n; i++) { await app.sleep(150); await app.frame(90); }
        await app.mouse('mouseReleased', { button: 'left', clickCount: 1 });
        await app.press(false);
      };
      await hold({ x: 620, y: 300 }, 6);
      await app.hold(700);
      await app.say('');
      await app.click('css:button[title^="Push"]');
      await number(app, 'Intensity', 40);
      await app.say('Push');
      await hold({ x: 620, y: 300 }, 8);
      await app.hold(1200);
    },
  },
  {
    id: 'agent-follow', clip: true, shows: [SIM, 'src/simulator/InspectAgentPopover.tsx'], size: [1200, 800],
    async run(app) {
      await run(app, 'Boids - Flocking', 200);
      await zoom(app, 5);
      await app.sleep(300);
      await app.click('Show brush cursor');
      const it = await anAgent(app);
      await app.record({ x: 300, y: 60, w: 660, h: 520 });
      await app.move(it);
      await app.say('Shift + click');
      await app.click(it, { modifiers: 8 });
      await app.sleep(300);
      await app.hold(1200);
      await app.say('Follow');
      await app.click('css:button[title^="Follow this agent"]');
      await app.sleep(200);
      await app.hold(700);
      await app.say('');
      await app.point(false);
      await film(app, 24, 3, 110);
      await app.hold(1000);
      await app.eval(() => window.__help.find('Show brush cursor').click());
    },
  },
  {
    id: 'agent-sprites', shows: ['src/modeler/panels/MappingsPanelContent.tsx'], size: [1200, 1000],
    async run(app) {
      await app.load('Boids - Flocking');
      await panel(app, 'Mappings');
      await app.sleep(300);
      // A picture with four fish, one in each row, that beat their tails.
      await app.eval(async () => {
        const c = Object.assign(document.createElement('canvas'), { width: 384, height: 384 }), g = c.getContext('2d');
        for (let i = 0; i < 16; i++) {
          const x = (i % 4) * 96 + 48, y = Math.floor(i / 4) * 96 + 48, bend = Math.sin(i / 2 * Math.PI) * 16;
          g.fillStyle = ['#f4a340', '#4cc9f0', '#8bd450', '#e05a7a'][Math.floor(i / 4)];
          g.beginPath(); g.ellipse(x + 8, y, 26, 15, 0, 0, 7); g.fill();
          g.beginPath(); g.moveTo(x - 14, y); g.lineTo(x - 38, y - 14 + bend); g.lineTo(x - 38, y + 14 + bend); g.fill();
          g.fillStyle = '#10131a'; g.beginPath(); g.arc(x + 22, y - 4, 3, 0, 7); g.fill();
        }
        const data = new DataTransfer();
        data.items.add(new File([await new Promise(r => c.toBlob(r))], 'fish.png', { type: 'image/png' }));
        const input = [...document.querySelector('button[title*="sliced into frames"]').parentElement.parentElement.querySelectorAll('input[type=file]')].pop();
        input.files = data.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
      });
      await app.sleep(800);
      // Only the first row, as one would for one fish.
      const sheet = await app.eval(() => { const r = [...document.querySelectorAll('canvas, img')].map(e => e.getBoundingClientRect()).filter(r => r.width > 300 && r.width < 700).pop(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
      for (let i = 15; i > 3; i--) await app.click({ x: sheet.x + (i % 4 + 0.6) * sheet.w / 4, y: sheet.y + (Math.floor(i / 4) + 0.6) * sheet.h / 4 });
      await app.move({ x: 1180, y: 980 });
      await app.sleep(300);
      return { x: 160, y: 40, w: 640, h: 920 };
    },
  },
];
