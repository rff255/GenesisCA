// Small models for the pictures, built in the page with the app's own functions, so that they
// are what somebody would get who clicks them together.

const PARTS = ['/src/model/defaultModel.ts', '/src/model/diagramEdits.ts', '/src/model/types.ts'];

/** A forest: trees burn, burnt ground grows trees again. `upTo` says how much of the diagram is there. */
export const forest = (app, upTo = 'all') => app.make(PARTS, (base, edits, _t, upTo) => {
  const A = 'land', N = 'moore';
  let m = {
    ...structuredClone(base.EMPTY_MODEL),
    attributes: [{
      id: A, name: 'Land', type: 'tag', description: '', isModelAttribute: false, defaultValue: '0', tagOptions: ['Tree', 'Fire'],
    }, { id: 'chance', name: 'Lightning', type: 'float', description: '', isModelAttribute: true, defaultValue: '0.0002', hasBounds: true, min: 0, max: 0.01 }],
    indicators: upTo === 'colors' ? [{ id: 'land', name: 'Land', kind: 'linked', dataType: 'tag', defaultValue: '0', accumulationMode: 'per-generation',
      linkedAttributeId: A, linkedAggregation: 'frequency', watched: true,
      chartSettings: { seriesColors: { Tree: '#3f9b4f', Fire: '#e07b2c', Ash: '#8a8a8a' } } }] : [],
    neighborhoods: [{ id: N, name: 'Moore', description: '', coords: [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]], margin: 2 }],
    mappings: [{ id: 'view', name: 'Land', description: '', isAttributeToColor: true, redDescription: '', greenDescription: '', blueDescription: '',
      linked: true, linkedAttributeId: A,
      linkedColors: { tag: [[63, 155, 79], [224, 123, 44], [90, 90, 90]].map(([r, g, b]) => ({ r, g, b })) } }],
  };
  m.properties = { ...m.properties, name: 'Forest', gridWidth: 120, gridHeight: 120 };
  m = edits.addDiagram(m, A);
  const at = () => m.attributes[0].diagram;
  m = edits.moveElements(m, A, { [at().states[0].id]: { x: 0, y: 0 }, [at().states[1].id]: { x: 320, y: 0 } }, {});
  if (upTo === 'two') return m;
  m = edits.addState(m, A, { x: 160, y: 180 }, undefined, 'ash');
  m = edits.renameElement(m, A, 'ash', 'Ash');
  m.mappings[0].linkedColors.tag[2] = { r: 74, g: 74, b: 74 }; // a new option gets a color of its own; ash is gray
  const [tree, fire] = at().states.map(s => s.id);
  m = edits.addArrow(m, A, tree, fire, 'a1');
  m = edits.addArrow(m, A, fire, 'ash', 'a2');
  m = edits.addArrow(m, A, 'ash', tree, 'a3');
  const random = { name: 'luck', kind: 'random', min: '0', max: '1' };
  m = edits.setCheck(m, A, 'a1', { kind: 'formula', expression: 'burning >= 1 or luck < lightning', inputs: [
    { name: 'burning', kind: 'neighborCount', neighborhoodId: N, attributeId: A, test: { op: '==', value: '1' } }, random,
    { name: 'lightning', kind: 'modelAttribute', attributeId: 'chance' }] });
  m = edits.setCheck(m, A, 'a2', { kind: 'always' });
  m = edits.setCheck(m, A, 'a3', { kind: 'formula', expression: 'luck < 0.02', inputs: [random] });
  m = edits.addRunNode(m, A, 'step');
  if (upTo === 'colors') m = edits.colorAsView(m, A, 'view');
  return m;
}, upTo);

/** In the Modeler, with the Attributes panel open and the diagram of a tag on the canvas. */
export async function openDiagramOf(app, name) {
  if (!(await app.has('css:[class*=panelShell]')) || !(await app.has('Cell Attributes'))) await app.click('css:button[title^="Attributes"]');
  await app.click(name, { count: 2, root: 'css:[class*=panelShell]' });
  await app.until(() => !!document.querySelector('[class*=StateDiagram] .react-flow, .react-flow__node-state'));
  await app.sleep(500);
}

/** A wolf with a group around two of its states, and a third waiting beside it. */
export const wolves = app => app.make(PARTS, (base, edits) => {
  const A = 'wolf';
  let m = {
    ...structuredClone(base.EMPTY_MODEL),
    attributes: [{ id: A, name: 'Wolf', type: 'tag', description: '', isModelAttribute: false, defaultValue: '0', tagOptions: ['Sleeps'] }],
  };
  m = edits.addDiagram(m, A);
  const first = m.attributes[0].diagram.states[0].id;
  m = edits.moveElements(m, A, { [first]: { x: 20, y: 40 } }, {});
  m = edits.addGroup(m, A, { x: 260, y: -20 }, undefined, 'awake');
  m = edits.renameElement(m, A, 'awake', 'Awake');
  m = edits.resizeGroup(m, A, 'awake', { w: 200, h: 190 });
  for (const [id, name, x, y, group] of [['hunts', 'Hunts', 280, 40, 'awake'], ['eats', 'Eats', 20, 200], ['flees', 'Flees', 560, 60]]) {
    m = edits.addState(m, A, { x, y }, group, id);
    m = edits.renameElement(m, A, id, name);
  }
  m = edits.addArrow(m, A, first, 'hunts', 'a1');
  return edits.setCheck(m, A, 'a1', { kind: 'always' });
});

/** A model whose rule is an example graph of a page of the Help. `move` shifts nodes: { id: [x, y] }. */
export const example = (app, page, name, move = {}, more = {}) => app.make(['/src/model/defaultModel.ts', `/src/help/topics/${page}.tsx`], (base, page, name, move, more) => {
  const { model, nodes, edges } = structuredClone(page[name]);
  for (const n of nodes) if (move[n.id]) n.position = { x: move[n.id][0], y: move[n.id][1] };
  return { ...structuredClone(base.EMPTY_MODEL), ...model, graphNodes: nodes, graphEdges: edges, ...more,
    properties: { ...base.EMPTY_MODEL.properties, ...model.properties, name: 'Example', gridWidth: 40, gridHeight: 40 } };
}, name, move, more);

/** The model of a card of File > New. */
export const card = (app, id) => app.make(['/src/model/archetypes.ts'], (a, id) => a.buildArchetypeModel(id), id);
