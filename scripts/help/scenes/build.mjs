import { card, forest } from '../models.mjs';
import { panel } from '../panels.mjs';

const PANELS = 'src/modeler/panels/';

export default [
  {
    id: 'modeler', shows: ['src/modeler/ModelerView.tsx', 'src/modeler/ActivityBar.tsx', 'src/modeler/RightActivityBar.tsx', `${PANELS}PropertiesSetupTab.tsx`], size: [1200, 700],
    async run(app) {
      await app.load('Game Of Life');
      await panel(app, 'Properties');
      await app.click('css:.react-flow__controls-fitview');
      await app.sleep(400);
      return 'css:body';
    },
  },
  {
    id: 'new-model', shows: ['src/components/NewModelDialog.tsx', 'src/model/archetypes.ts'],
    async run(app) {
      await app.click('File'); await app.click('New'); await app.click('Empty');
      await app.sleep(300);
      return 'css:[role=dialog] > div';
    },
  },
  {
    id: 'pipeline', shows: ['src/modeler/pipeline/PipelineView.tsx', 'src/modeler/pipeline/Pipeline.module.css', 'src/model/pipelineSteps.ts', 'src/model/generationPipeline.ts', 'src/model/archetypes.ts', 'src/model/starterRules.ts'], size: [1240, 900],
    async run(app) {
      await app.load(await card(app, 'tissue'));
      await app.mode('Modeler');
      await app.click('css:button[title^="Properties"]'); // closes the panel
      await app.click('Pipeline');
      await app.click('Collision, soft');
      await app.move({ x: 20, y: 700 });
      await app.sleep(300);
      return { x: 44, y: 36, w: 1196, h: 664 };
    },
  },
  {
    id: 'attributes', shows: [`${PANELS}AttributesPanelContent.tsx`], size: [1200, 660],
    async run(app) {
      await app.load('Extended Wireworld');
      await panel(app, 'Attributes');
      await app.click('Type');
      await app.sleep(300);
      return { x: 0, y: 36, w: 684, h: 620 };
    },
  },
  {
    id: 'neighborhoods', clip: true, shows: [`${PANELS}NeighborhoodsPanelContent.tsx`, `${PANELS}Neighborhood2DParametric.tsx`], size: [1200, 1000],
    async run(app) {
      await app.load(await app.make(['/src/model/defaultModel.ts'], base => ({ ...structuredClone(base.EMPTY_MODEL),
        neighborhoods: [{ id: 'n', name: 'Near and far', description: '', coords: [], margin: 5 }] })));
      await panel(app, 'Neighborhoods');
      await app.click('Near and far');
      await app.sleep(300);
      const from = await app.box('Parametric shape');
      await app.record({ x: from.x - 12, y: from.y - 14, w: 330, h: 700 });
      await app.click('Generate shape');
      await app.hold(700);
      await app.click('Ring');
      const middle = await app.eval(() => {
        const cells = [...document.querySelectorAll('[class*=gridCell]')].map(e => e.getBoundingClientRect()).filter(r => r.width > 8 && Math.abs(r.width - r.height) < 2);
        const n = Math.sqrt(cells.length); const m = cells[(cells.length - 1) / 2];
        return { n, x: m.x + m.width / 2, y: m.y + m.height / 2, step: cells[1].x - cells[0].x };
      });
      const cell = dx => ({ x: middle.x + dx * middle.step, y: middle.y });
      await app.say('Center'); await app.click(cell(0));
      await app.hold(300);
      await app.say('Inner edge'); await app.click(cell(4));
      await app.hold(300);
      await app.say('Outer edge'); await app.click(cell(5));
      await app.say('');
      await app.move({ x: from.x + 290, y: from.y + 20 });
      await app.hold(2200);
    },
  },
  {
    id: 'linked-colors', shows: [`${PANELS}MappingsPanelContent.tsx`], size: [1300, 720],
    async run(app) {
      await app.load(await app.make(['/src/model/defaultModel.ts'], base => ({ ...structuredClone(base.EMPTY_MODEL),
        attributes: [{ id: 'heat', name: 'Heat', type: 'float', description: '', isModelAttribute: false, defaultValue: '0' }],
        mappings: [{ id: 'v', name: 'Heat', description: '', isAttributeToColor: true, redDescription: '', greenDescription: '', blueDescription: '', linked: true, linkedAttributeId: 'heat' }] })));
      await panel(app, 'Mappings');
      await app.click('Heat');
      await app.sleep(400);
      return { x: 0, y: 36, w: 684, h: 640 };
    },
  },
  {
    id: 'indicators', shows: ['src/simulator/IndicatorDisplay.tsx', 'src/simulator/IndicatorMultiLineChart.tsx'], size: [1240, 700],
    async run(app) {
      await app.load(await forest(app, 'colors'));
      await app.mode('Simulator');
      await app.sleep(500);
      await app.seed();
      await app.move({ x: 700, y: 300 });
      await app.steps(1);
      await app.click('css:button[title*="Bars" i]').catch(() => {});
      await app.move({ x: 700, y: 300 });
      await app.steps(120, 0);
      await app.sleep(400);
      return { x: 230, y: 36, w: 1010, h: 640 };
    },
  },
];
