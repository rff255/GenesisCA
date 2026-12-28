import { example } from '../models.mjs';

export default [
  {
    id: 'overseer', clip: true, shows: ['src/simulator/ExperimentsPanel.tsx', 'public/models/GoL Replicate Statistics.gcaproj'], size: [1200, 760],
    async run(app) {
      await app.load('GoL Replicate Statistics');
      await app.mode('Simulator');
      await app.sleep(500);
      await app.click('Overseer Experiments');
      await app.sleep(300);
      await app.record({ x: 560, y: 36, w: 640, h: 660 });
      await app.click('▶ Run Experiment');
      await app.move({ x: 300, y: 700 });
      await app.point(false);
      for (let i = 0; i < 60 && !(await app.eval(() => /Experiment completed/.test(document.body.textContent))); i++) { await app.sleep(250); await app.frame(200); }
      await app.sleep(300);
      await app.hold(2500);
    },
  },
  {
    id: 'save-dialog', shows: ['src/components/SaveProjectDialog.tsx'], size: [1200, 900],
    async run(app) {
      await app.load(await example(app, 'start', 'life'));
      await app.click('File');
      await app.sleep(200);
      await app.click('Save');
      await app.sleep(400);
      return app.eval(() => {
        const r = [...document.querySelectorAll('button')].find(b => b.textContent === 'Cancel').closest('div:has(input)').getBoundingClientRect();
        return { x: r.x, y: r.y, w: r.width, h: r.height };
      });
    },
  },
];
