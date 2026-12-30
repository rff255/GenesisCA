export default [
  {
    id: 'welcome-live', shows: ['src/live/LiveSplitter.tsx', 'src/modeler/vpl/CaNode.tsx', 'src/App.tsx'], size: [1300, 700],
    async run(app) {
      await app.load('Game Of Life');
      await app.mode('Live');
      await app.sleep(700);
      await app.seed();
      await app.move({ x: 980, y: 300 });
      await app.steps(30);
      return 'css:body';
    },
  },
  {
    id: 'library', shows: ['src/library/ModelsLibrary.tsx', 'src/library/ModelsLibrary.module.css'], size: [1200, 800],
    async run(app) {
      await app.mode('Library');
      await app.until(() => [...document.querySelectorAll('img')].filter(i => i.complete && i.naturalWidth).length > 6);
      await app.sleep(1500);
      return { x: 0, y: 0, w: 1200, h: 800 };
    },
  },
  {
    id: 'first-attribute', clip: true, shows: ['src/modeler/panels/AttributesPanelContent.tsx', 'src/components/NewModelDialog.tsx'], size: [1100, 620],
    async run(app) {
      await app.click('File'); await app.click('New'); await app.click('Empty'); await app.click('Create');
      await app.sleep(700);
      await app.record({ x: 0, y: 36, w: 760, h: 440 });
      await app.click('css:button[title^="Attributes"]');
      await app.hold(300);
      await app.click('+ Add Cell Attribute');
      await app.hold(500);
      const name = await app.eval(() => { const e = [...document.querySelectorAll('input')].find(i => i.value === 'new_attribute').getBoundingClientRect(); return { x: e.x, y: e.y, w: e.width, h: e.height }; });
      await app.click(name, { count: 3 });
      await app.type('Alive');
      await app.hold(1800);
    },
  },
  {
    // The graph of the page itself, so that what the page tells people to build does run.
    id: 'first-run', clip: true, shows: ['src/help/topics/start.tsx', 'src/simulator/ManualBrushPanel.tsx'], size: [1240, 720],
    async run(app) {
      await app.load(await app.make(['/src/model/defaultModel.ts', '/src/help/topics/start.tsx'], (base, page) => {
        const { model, nodes, edges } = page.life;
        return { ...structuredClone(base.EMPTY_MODEL), ...structuredClone(model), properties: { ...base.EMPTY_MODEL.properties, name: 'My first model', gridWidth: 42, gridHeight: 26 }, graphNodes: nodes, graphEdges: edges };
      }));
      await app.sleep(600);
      const right = await app.eval(() => { const e = [...document.querySelectorAll('select')].find(s => [...s.options].some(o => o.textContent === 'True')); e.id = 'help-value'; return true; });
      if (!right) throw new Error('no value to paint');
      await app.record({ x: 190, y: 40, w: 1050, h: 600 });
      await app.say('Alive: True');
      await app.eval(() => { const e = document.getElementById('help-value'); const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; set.call(e, [...e.options].find(o => o.textContent === 'True').value); e.dispatchEvent(new Event('change', { bubbles: true })); });
      await app.move('css:#help-value');
      await app.hold(600);
      await app.say('Draw');
      // The board is 42 cells wide and fills the window from (200, 124) on.
      const cell = (col, row) => ({ x: 200 + 19.6 * (col + 0.5), y: 124 + 19.6 * (row + 0.5) });
      await app.drag(cell(8, 8), cell(17, 8));
      await app.drag(cell(30, 13), cell(31, 13));
      await app.drag(cell(29, 14), cell(30, 14));
      await app.click(cell(30, 15));
      await app.say('Play');
      await app.hold(400);
      await app.say('');
      await app.steps(30, 160);
      await app.hold(1000);
    },
  },
];
