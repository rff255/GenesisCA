// WHY THE WORLD HAS TO BE BUILT AGAIN, in words.
//
// The worker lays out its memory once, for one model. An edit that needs another layout (or
// another engine) starts the world again. `rebuildCauses` is what decides that, so there is no
// such edit without a sentence about it: Live asks with these sentences, and in the background
// the notice in the Modeler says them afterwards.
//
// A cause that `follows` is not what somebody just changed, but what comes from it: a node that
// makes agents move with forces, or one that another engine has to run. Only these need a
// notice. Who sets another grid size knows it.
import { agentSettings, because, type AgentReason } from '../model/agentSettings';
import { withoutEffect } from '../model/agentEffects';
import { motionModeCode, resolveAgentFieldGates } from '../model/agentFieldGating';
import { resolveMaxBonds } from '../model/centerBased';
import { ENGINE_CHOICE_LABEL, enginesKey, selectedAgentEngine, selectedGridEngine } from '../model/engineResolution';
import { reasonNames } from '../model/ruleNames';
import type { AgentSettingName, Attribute, CAModel, EngineId, MotionMode, SettledModel } from '../model/types';
import { bondReqSlotsForModel, BOND_REQUEST_NODE_TYPES } from '../modeler/vpl/compiler/bondRequestQueue';
import { hasGlyphsInModel } from '../modeler/vpl/compiler/glyphsUsage';
import { engineIndicators } from '../modeler/vpl/compiler/graphScans';
import { subAttrInfo } from '../modeler/vpl/compiler/subAttribute';

export interface RebuildCause {
  text: string;
  /** It comes from an edit of something else. */
  follows?: boolean;
  /** Its row in Properties › Agents. */
  setting?: AgentSettingName;
}

// --- attributes -------------------------------------------------------------------

/** `parentValues` plus the states of `parentGroups`. */
export function enablingValues(a: Attribute, list: Attribute[]): string[] | undefined {
  return a.parentGroups?.length ? subAttrInfo(a, { attributes: list })?.parentValues : a.parentValues;
}

/** Is `b` the same as `a` for the memory of the worker? Name, description, bounds and the numbers
 *  of a table (`updateInteractionTable`) are not part of it. */
function sameLayout(a: Attribute, prev: Attribute[], b: Attribute, curr: Attribute[]): boolean {
  if (a === b) return true;
  if (a.id !== b.id) return false;
  if (a.type !== b.type) return false;
  if (a.isModelAttribute !== b.isModelAttribute) return false;
  if (a.defaultValue !== b.defaultValue) return false;
  // A `vector` attr's dims drive its component count (2 vs 3 float buffers) — a
  // change re-lays out the SoA, so it needs a full reinit. defaultValue usually
  // changes alongside (the dropdown resets it), but guard the dims directly so a
  // hand-edited file / independent-dims edit can't desync compiler vs worker.
  if ((a.vectorDims ?? 2) !== (b.vectorDims ?? 2)) return false;
  if (a.boundaryValue !== b.boundaryValue) return false;
  // Generic Agent Platform: the agent field-access permission drives fieldSpecs
  // (which cell attrs are threaded as `_field_` into the agent loop) — a change
  // alters the agent loop signature, so it needs a full worker reinit.
  if ((a.agentAccess ?? 'none') !== (b.agentAccess ?? 'none')) return false;
  if (a.parentAttributeId !== b.parentAttributeId) return false;
  if (a.undefinedValue !== b.undefinedValue) return false;
  if (a.neighborhoodHintId !== b.neighborhoodHintId) return false;
  // tagOptions order matters (face-pattern lookup keys + node-config tag indices)
  const at = a.tagOptions, bt = b.tagOptions;
  const al = at?.length ?? 0, bl = bt?.length ?? 0;
  if (al !== bl) return false;
  for (let j = 0; j < al; j++) if (at![j] !== bt![j]) return false;
  // parentValues order matters (sub-attribute parent-check)
  if (!a.parentGroups?.length !== !b.parentGroups?.length) return false;
  const ap = enablingValues(a, prev), bp = enablingValues(b, curr);
  const apl = ap?.length ?? 0, bpl = bp?.length ?? 0;
  if (apl !== bpl) return false;
  for (let j = 0; j < apl; j++) if (ap![j] !== bp![j]) return false;
  // facePatternAssignments: compare as a key→value map
  const fpaA = a.facePatternAssignments ?? {};
  const fpaB = b.facePatternAssignments ?? {};
  const fpaKeys = new Set([...Object.keys(fpaA), ...Object.keys(fpaB)]);
  for (const k of fpaKeys) if (fpaA[k] !== fpaB[k]) return false;
  // Lookup Table key sources: changing which palette / tag attribute an axis
  // uses changes the table's dimensions → memory layout → requires full reinit.
  if (JSON.stringify(a.rowKeySource) !== JSON.stringify(b.rowKeySource)) return false;
  if (JSON.stringify(a.colKeySource) !== JSON.stringify(b.colKeySource)) return false;
  return true;
}

/** Two lists of attributes that need the same memory. Their order counts: the regions lie in it. */
export const attrsStructurallyEqual = (prev: Attribute[], curr: Attribute[]): boolean =>
  prev === curr || (prev.length === curr.length && prev.every((a, i) => sameLayout(a, prev, curr[i]!, curr)));

/** Layout-affecting signature of the variegation config: the source attribute
 *  (drives facePatternLookup size) + each palette's label COUNT (drives the
 *  dimensions of any facePalette-keyed Lookup Table). A change here resizes
 *  wasmMemory regions, so it must force a full worker reinit rather than a soft
 *  recompile (which would leave stale-sized table views and crash on set()). */
function variegatedLayoutKey(model: CAModel): string {
  const v = model.variegatedCells;
  if (!v?.enabled) return 'off';
  const palettes = (v.facePalettes ?? []).map(p => `${p.id}:${p.labels.length}`).join(',');
  return `${v.sourceAttributeId}|${palettes}`;
}

// --- in words ---------------------------------------------------------------------

const direct = (...texts: string[]): RebuildCause[] => texts.map(text => ({ text }));
const quoted = (names: string[]): string => {
  const shown = names.slice(0, 2).map(n => `“${n}”`);
  return names.length > 2 ? `${shown.join(', ')} and ${names.length - 2} more` : shown.join(' and ');
};
/** "New attribute: “heat”", for the items of a list that are new, gone or different. */
function listed<T extends { id: string; name: string }>(one: string, many: string, before: readonly T[], after: readonly T[], same: (a: T, b: T) => boolean): RebuildCause[] {
  const was = new Map(before.map(x => [x.id, x])), is = new Map(after.map(x => [x.id, x]));
  const say = (what: string, items: readonly T[]): string[] => (items.length > 0 ? [`${what} ${items.length > 1 ? many : one}: ${quoted(items.map(x => x.name))}.`] : []);
  const said = [
    ...say('New', after.filter(x => !was.has(x.id))),
    ...say('Removed', before.filter(x => !is.has(x.id))),
    ...say('Changed', after.filter(x => was.has(x.id) && !same(was.get(x.id)!, x))),
  ];
  return direct(...(said.length > 0 ? said : [`The order of the ${many} changed.`]));
}

const MOTION: Record<MotionMode, string> = { force: 'Force', velocity: 'Velocity', static: 'Static' };
const RANK: Record<MotionMode, number> = { static: 0, velocity: 1, force: 2 };

/** What changed in the settings of the agents: Motion, the bonds, and what is kept for each agent. */
function agentCauses(a: SettledModel, b: SettledModel): RebuildCause[] {
  const was = agentSettings(a), is = agentSettings(b), gateA = resolveAgentFieldGates(a), gateB = resolveAgentFieldGates(b);
  const said: RebuildCause[] = [];
  const setting = (name: AgentSettingName, what: string, why: string): void => {
    // From the menu, also with "Automatic" chosen there: it was the user.
    const chosen = a.centerBased?.choices?.[name] !== b.centerBased?.choices?.[name];
    said.push({ text: `${what}, ${is[name].byHand ? 'set by hand' : why}.`, setting: name, follows: !chosen });
  };
  const by = (reasons: readonly AgentReason[]): string => `because of ${reasonNames(b, reasons)}`;

  if (motionModeCode(a.centerBased) !== motionModeCode(b.centerBased)) {
    const to = is.motion.value, less = !was.motion.byHand && RANK[to] < RANK[was.motion.value];
    setting('motion', `Motion becomes ${MOTION[to]}`, to === 'static' ? `as no rule moves the agents${less ? ' any more' : ''}` : less ? 'as nothing pushes or pulls the agents any more' : by(is.motion.reasons));
    const stopped = withoutEffect(b).momentum;
    if (stopped.length > 0) said[0]!.text += ` Momentum is 0, so ${reasonNames(b, stopped)} does nothing: raise Momentum to keep the velocity.`;
  }

  const roomA = resolveMaxBonds(a.centerBased), roomB = resolveMaxBonds(b.centerBased), slotsA = bondReqSlotsForModel(a), slotsB = bondReqSlotsForModel(b);
  const onA = was.bonds.value !== 'off', onB = is.bonds.value !== 'off';
  if (roomA !== roomB && onA !== onB) {
    setting('bonds', `Agents ${onB ? `can have bonds now, up to ${roomB}` : 'have no bonds any more'}`, onB ? by(is.bonds.reasons) : 'as no rule needs them');
  } else {
    if (roomA !== roomB) said.push(...direct(`Max bonds / agent becomes ${roomB}.`));
    if (slotsA !== slotsB) {
      if (slotsB === 1) said.push({ text: 'No rule makes or breaks bonds any more.', follows: true });
      else if (slotsA === 1) said.push({ text: `Rules make or break bonds now, ${by(because(b, n => BOND_REQUEST_NODE_TYPES.has(n.type)))}.`, follows: true });
      else said.push(...direct(`Bond requests / agent / step becomes ${slotsB - 1}.`));
    }
  }

  if (gateA.targetRadius !== gateB.targetRadius) {
    if (was.growth.value !== is.growth.value) setting('growth', gateB.targetRadius ? 'Agents grow now' : 'Agents do not grow any more', gateB.targetRadius ? by(is.growth.reasons) : 'as no rule needs it');
    else said.push({ text: gateB.targetRadius ? `The size of agents changes now, ${by(because(b, n => n.type === 'setAgentRadius' || n.type === 'setTargetRadius'))}.` : 'No rule changes the size of agents any more.', follows: true });
  }
  if (gateA.age !== gateB.age) said.push({ text: gateB.age ? `Agents count their age now, ${by(is.age.reasons)}.` : 'Agents do not count their age any more, as no rule reads it.', follows: true });
  if (gateA.sprites !== gateB.sprites) {
    const node = because(gateB.sprites ? b : a, n => n.type === 'setAgentSprite');
    said.push({ text: gateB.sprites ? `Agents can have sprites now${node.length > 0 ? `, ${by(node)}` : ''}.` : 'Agents have no sprites any more.', follows: node.length > 0 });
  }
  if (gateA.density !== gateB.density) {
    // Collision, attraction and charge need the count as well, and somebody just switched one.
    const node = because(gateB.density ? b : a, n => n.type === 'neighbourDensity' || n.type === 'divideAgent');
    said.push({ text: gateB.density ? `The agents near each agent are counted now${node.length > 0 ? `, ${by(node)}` : ' for the physics'}.` : 'The agents near each agent are not counted any more.', follows: node.length > 0 });
  }
  return said;
}

const agentsOn = (m: CAModel): boolean => !!m.topologyMode?.agents;
const cellsOn = (m: CAModel): boolean => m.topologyMode?.gridCells !== false;
const deep = (m: CAModel): number => m.properties.gridDepth ?? 1;
const flat = (m: CAModel): boolean => (m.properties.dimension ?? '2d') === '2d';
const agentMode = (m: CAModel): string => m.centerBased?.agentUpdateMode ?? 'async';
const engineCount = (m: CAModel): number => engineIndicators(m).length;
const SCHEME: Record<string, string> = { 'random-order': 'Random Order', 'random-independent': 'Random Independent', cyclic: 'Cyclic' };
const sameItems = (a: readonly unknown[], b: readonly unknown[]): boolean => a === b || (a.length === b.length && a.every((x, i) => x === b[i]));
const byIdentity = (a: unknown, b: unknown): boolean => a === b;
const attributes = (one: string, many: string, a: Attribute[], b: Attribute[]): RebuildCause[] => listed(one, many, a, b, (x, y) => sameLayout(x, a, y, b));

/** Every reason for another layout: when it is one, and what it is called. A new one belongs
 *  here, and nowhere else. */
const CHECKS: [differ: (a: SettledModel, b: SettledModel) => boolean, say: (a: SettledModel, b: SettledModel) => RebuildCause[]][] = [
  // Whether there is an agent store, and neighbor tables with the step of the cells.
  [(a, b) => agentsOn(a) !== agentsOn(b), (_, b) => direct(`Agents are switched ${agentsOn(b) ? 'on' : 'off'}.`)],
  [(a, b) => cellsOn(a) !== cellsOn(b), (_, b) => direct(`The cell grid is switched ${cellsOn(b) ? 'on' : 'off'}.`)],
  // The fields of each agent, the bonds and the queue for them are baked into the compiled
  // rules as offsets, and Motion into the pass of the forces.
  [(a, b) => motionModeCode(a.centerBased) !== motionModeCode(b.centerBased) || resolveMaxBonds(a.centerBased) !== resolveMaxBonds(b.centerBased)
    || bondReqSlotsForModel(a) !== bondReqSlotsForModel(b) || JSON.stringify(resolveAgentFieldGates(a)) !== JSON.stringify(resolveAgentFieldGates(b)),
  (a, b) => (agentsOn(a) && agentsOn(b) ? agentCauses(a, b) : [])],
  [(a, b) => (a.centerBased?.maxAgents ?? 0) !== (b.centerBased?.maxAgents ?? 0), (_, b) => direct(`Max agents becomes ${b.centerBased?.maxAgents ?? 0}.`)],
  // Attributes with one buffer or two.
  [(a, b) => agentMode(a) !== agentMode(b), (_, b) => direct(`The agents are updated ${agentMode(b) === 'sync' ? 'synchronously' : 'asynchronously'} now.`)],
  // W * H * D is in the buffers, and as a number in the rules on WebAssembly and WebGPU.
  [(a, b) => a.properties.gridWidth !== b.properties.gridWidth || a.properties.gridHeight !== b.properties.gridHeight || deep(a) !== deep(b) || flat(a) !== flat(b),
    (_, b) => direct(`The size becomes ${b.properties.gridWidth} × ${b.properties.gridHeight}${flat(b) ? '' : ` × ${deep(b)}`}.`)],
  [(a, b) => a.properties.boundaryTreatment !== b.properties.boundaryTreatment, (_, b) => direct(`The boundary becomes ${b.properties.boundaryTreatment === 'torus' ? 'Torus' : cellsOn(b) ? 'Constant' : 'Walls'}.`)],
  [(a, b) => a.properties.updateMode !== b.properties.updateMode, (_, b) => direct(`The cells are updated ${b.properties.updateMode === 'asynchronous' ? 'asynchronously' : 'synchronously'} now.`)],
  [(a, b) => a.properties.asyncScheme !== b.properties.asyncScheme, (_, b) => direct(`The update scheme becomes ${SCHEME[b.properties.asyncScheme || 'random-order']}.`)],
  // The list of the active cells and the packed neighbor tables.
  [(a, b) => JSON.stringify(a.properties.skipIsolatedEmpty ?? null) !== JSON.stringify(b.properties.skipIsolatedEmpty ?? null), () => direct('The settings of Skip Isolated Empty Cells changed.')],
  [(a, b) => !attrsStructurallyEqual(a.attributes, b.attributes), (a, b) => attributes('attribute', 'attributes', a.attributes, b.attributes)],
  [(a, b) => !attrsStructurallyEqual(a.agentAttributes ?? [], b.agentAttributes ?? []), (a, b) => attributes('agent attribute', 'agent attributes', a.agentAttributes ?? [], b.agentAttributes ?? [])],
  [(a, b) => !attrsStructurallyEqual(a.bondAttributes ?? [], b.bondAttributes ?? []), (a, b) => attributes('bond attribute', 'bond attributes', a.bondAttributes ?? [], b.bondAttributes ?? [])],
  [(a, b) => variegatedLayoutKey(a) !== variegatedLayoutKey(b), () => direct('The setup of the variegated cells changed.')],
  [(a, b) => !sameItems(a.neighborhoods, b.neighborhoods), (a, b) => listed('neighborhood', 'neighborhoods', a.neighborhoods, b.neighborhoods, byIdentity)],
  [(a, b) => !sameItems(a.mappings, b.mappings), (a, b) => listed('mapping', 'mappings', a.mappings, b.mappings, byIdentity)],
  [(a, b) => hasGlyphsInModel(a) !== hasGlyphsInModel(b), (_, b) => [{ text: hasGlyphsInModel(b) ? 'Cells show glyphs now, because of Set Cell Looks.' : 'No rule shows glyphs in the cells any more.', follows: true }]],
  // Each indicator has 8 bytes with other memory right behind them, and so has each category
  // that a rule reads (`engineIndicators`).
  [(a, b) => engineCount(a) !== engineCount(b), (a, b) => (a.indicators.length !== b.indicators.length
    ? listed('indicator', 'indicators', a.indicators, b.indicators, () => true)
    : [{ text: engineCount(b) > engineCount(a) ? 'A rule reads another category of an indicator now.' : 'A category of an indicator is not read by a rule any more.', follows: true }])],
];

const ENGINE_LAYERS = [['grid', 'The cells', cellsOn], ['agents', 'The agents', agentsOn]] as const;
/** The worker was started with these engines (`enginesKey`). Not taken from `a`: without the
 *  graphics card the same model now resolves to others. */
function engineCauses(a: SettledModel, b: SettledModel, started: string): RebuildCause[] {
  const was = started.split(' '), now = enginesKey(b).split(' '), chosen = selectedGridEngine(a) !== selectedGridEngine(b) || selectedAgentEngine(a.centerBased) !== selectedAgentEngine(b.centerBased);
  return ENGINE_LAYERS.flatMap(([, who, on], i) => (was[i] !== now[i] && on(a) && on(b)
    ? [{ text: `${who} run on ${ENGINE_CHOICE_LABEL[now[i] as EngineId]} now, no longer on ${ENGINE_CHOICE_LABEL[was[i] as EngineId]}.`, follows: !chosen }] : []));
}

/** Why the worker that runs `applied` cannot go on with `model`. Empty: it can. */
export function rebuildCauses(applied: SettledModel, model: SettledModel, startedEngines = enginesKey(applied)): RebuildCause[] {
  if (applied === model && startedEngines === enginesKey(model)) return [];
  let needed = startedEngines !== enginesKey(model);
  const said = CHECKS.flatMap(([differ, say]) => (differ(applied, model) ? (needed = true, say(applied, model)) : []));
  if (needed) said.push(...engineCauses(applied, model, startedEngines));
  return needed && said.length === 0 ? direct('The model needs another memory layout.') : said;
}
