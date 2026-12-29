// WHAT HAPPENS IN ONE GENERATION OF THIS MODEL, in the order of the engine: which steps are the
// rules of the user, which are the engine's, which do nothing, and why.
//
// One list for whoever shows it. What it says about on and off comes from what the engine and
// Properties › Agents ask too: the rules that run (ruleScan.ts), the settings that follow from
// them (agentSettings.ts) and what leaves them without effect (agentEffects.ts). A loose node
// runs nothing, so it switches nothing on. The reasons are data here; ruleNames.ts has the words.
//
// It says what the model asks for, not whether a rule has an error or a shortcut was taken.
//
// `test-generation-pipeline.mjs` compares the order with the source of the worker, and
// `verify-agent-effects.mjs` compares on and idle with runs of the engine.

import type { AgentSettings, CAModel } from './types';
import { agentSettings, because, settingsOf, FIELD_NODES, type AgentReason } from './agentSettings';
import { countedInRange, lowNumbers, withoutEffect, type LowNumber, type Why } from './agentEffects';
import { agentMotionMode } from './agentFieldGating';
import {
  cbNum, chargeGlobalMaxDistOf, chargeMaxDistOf, chargeStrengthOf, chargeThetaOf, effectiveAgentDt, layoutIterationsOf,
  resolveBondRequestDepth, resolveMaxBonds, usesCharge, usesGlobalCharge,
} from './centerBased';
import { resolveEngines } from './engineResolution';
import { nodeName } from './ruleNames';
import { ruleEvents, runningNodes, type RuleEvent } from './ruleScan';
import { agentSearches, binReach } from './searchRadii';
import { BOND_REQUEST_NODE_TYPES } from '../modeler/vpl/compiler/bondRequestQueue';
import { dividePartitionFromConfig } from '../modeler/vpl/compiler/dividePartition';
import { analyzeGeometryTaint } from '../modeler/vpl/compiler/geometryTaint';
import { engineIndicators, ruleUse } from '../modeler/vpl/compiler/graphScans';
import { periodicParams } from '../modeler/vpl/compiler/periodicExpand';
import { sparseSteppingEnabled } from '../modeler/vpl/compiler/sparseStepping';
import { planRuleMeasures } from '../simulator/engine/ruleValues';

/** When a phase runs.
 *   generation: in each one, so many times for one picture.
 *   event:      only when something happens, for example for each daughter of a division.
 *   frame:      once for each picture.
 *   reset:      once, at the start.
 *   paint:      when the user paints. */
export type PhaseTempo = 'generation' | 'event' | 'frame' | 'reset' | 'paint';
export type PhaseOwner = 'graph' | 'engine';
/** idle: it is there, but does nothing now. off: the model does not have it. */
export type PhaseState = 'on' | 'idle' | 'off';

export interface PipelinePhase {
  id: string;
  title: string;
  owner: PhaseOwner;
  tempo: PhaseTempo;
  state: PhaseState;
  /** Idle or off: why. */
  why: Why[];
  /** What it is there for: nodes, arrows and other physics. */
  reasons: AgentReason[];
  /** The event nodes it runs. */
  events: RuleEvent[];
  /** What it does, with the numbers of this model. */
  detail?: string;
  group?: PipelineGroupId;
  /** A phase that only keeps the books belongs to the step with this id. */
  step: string;
  /** It only decides where things are, and no rule of this model asks for that (geometryTaint.ts). */
  presentation?: boolean;
}

export type PipelineGroupId = 'forces' | 'structural';
export interface PipelineGroup { title: string; detail: string }

/** `forces` holds what is done again in each round, and nothing else. */
export function describePipelineGroups(model: CAModel): Record<PipelineGroupId, PipelineGroup> {
  const rounds = agentMotionMode(settingsOf(model)) === 'static' ? 1 : layoutIterationsOf(model.centerBased);
  return {
    forces: { title: 'Movement', detail: rounds === 1 ? '1 round' : `${rounds} rounds in each generation` },
    structural: { title: 'Bonds, deaths and divisions', detail: 'after all agents have moved' },
  };
}

/** What only decides where agents are. Finding neighbors is not here: rules use it too. */
export const PRESENTATION_PHASE_IDS: ReadonlySet<string> = new Set([
  'agent.forceReset', 'agent.yours', 'agent.charge', 'agent.softCollision', 'agent.attraction', 'agent.springs',
  'agent.integrate', 'agent.growth', 'agent.positional',
]);

export const TEMPO_LABEL: Record<PhaseTempo, string> = {
  generation: 'per generation', event: 'per event', frame: 'per picture', reset: 'once per reset', paint: 'when you paint',
};
export const TEMPO_TITLE: Record<PhaseTempo, string> = {
  generation: 'In each generation, so as many times for a picture as Gens/Frame says.',
  event: 'Only when it happens, not in each generation.',
  frame: 'Once for each picture, however many generations are between two.',
  reset: 'Once, when the model is loaded and with Reset.',
  paint: 'When you paint on the board.',
};

/** The phase that runs each event node. */
export const PHASE_OF_EVENT: Readonly<Record<string, string>> = {
  initEvent: 'init.cell', gridInit: 'init.grid', agentInit: 'init.agent',
  gridPeriodic: 'periodic.grid', agentPeriodic: 'periodic.agent',
  behaviourStep: 'agent.behaviour', periodicStep: 'agent.behaviour', divisionEvent: 'agent.divisionEvent',
  step: 'cell.step', outputMapping: 'color.cellsRule', agentOutputMapping: 'color.agentsRule',
  inputColor: 'paint.cells', agentInputMapping: 'paint.agents',
};

/** 0.30000000000000004 is 0.3. */
const num = (v: number): string => (Number.isInteger(v) || !Number.isFinite(v) ? String(v) : String(Math.round(v * 10000) / 10000));
const many = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;

/** How agents move, with the numbers of this model. The time step is the one that is used. */
export function integrationFormula(cfg: AgentSettings | undefined | null): string {
  const mode = agentMotionMode(cfg);
  if (mode === 'static') return 'only Set Agent Position moves agents';
  const maxSpeed = Math.max(0, cbNum(cfg, 'maxSpeed')), cap = maxSpeed > 0 ? `at most ${num(maxSpeed)}` : 'no speed limit';
  if (mode === 'velocity') return `place + v, the velocity that a rule set · ${cap}`;
  const momentum = Math.max(0, Math.min(0.999, cbNum(cfg, 'momentum'))), eta = Math.max(1e-6, cbNum(cfg, 'drag'));
  return `v = ${num(momentum)}·v + (${num(effectiveAgentDt(cfg).dt)}/${num(eta)})·ΣF, then place + v · ${cap}`;
}

/** "every 10 generations, from generation 3 on" */
function cadence({ config }: RuleEvent): string {
  const { period, phase } = periodicParams(config as Record<string, unknown>);
  return period === 1 ? 'every generation' : `every ${period} generations${phase > 0 ? `, from generation ${phase} on` : ''}`;
}

export function describeGenerationPipeline(model: CAModel): PipelinePhase[] {
  const out: PipelinePhase[] = [];
  const cells = model.topologyMode?.gridCells !== false, agents = !!model.topologyMode?.agents;
  const diagramName = (id: string): string => [...model.attributes, ...model.agentAttributes ?? []].find(a => a.id === id)?.name ?? '';

  type Rest = Partial<Pick<PipelinePhase, 'owner' | 'state' | 'why' | 'reasons' | 'detail' | 'group' | 'step'>>;
  const engine = (id: string, title: string, tempo: PhaseTempo, rest: Rest = {}): void => {
    out.push({ id, title, owner: 'engine', tempo, state: 'on', why: [], reasons: [], events: [], step: id, ...rest });
  };
  const events = [...(cells ? ruleEvents(model, 'cells') : []), ...(agents ? ruleEvents(model, 'agents') : [])];
  /** A step that runs events of the user. `idle`: why it does nothing although they are there. */
  const yours = (id: string, tempo: PhaseTempo, detail: (events: RuleEvent[]) => string, idle: Why[] = [], group?: PipelineGroupId): void => {
    const types = Object.keys(PHASE_OF_EVENT).filter(t => PHASE_OF_EVENT[t] === id), all = events.filter(e => types.includes(e.type));
    const live = all.filter(e => !e.empty), why: Why[] = all.length === 0 ? [{ nodes: types }] : live.length === 0 ? [{ fact: 'empty' }] : idle;
    const diagrams = [...new Set(all.flatMap(e => e.diagrams))].map(d => `“${diagramName(d)}”`);
    out.push({
      id, title: nodeName(types[0]!), owner: 'graph', tempo, group, step: id, events: all, reasons: [], why,
      state: all.length === 0 ? 'off' : why.length > 0 ? 'idle' : 'on',
      detail: detail(live) + (diagrams.length > 0 ? ` · runs the diagram${diagrams.length > 1 ? 's' : ''} ${diagrams.join(', ')}` : ''),
    });
  };
  const mapped = (list: { id: string; name: string }[] | undefined) => (evs: RuleEvent[]): string =>
    evs.map(e => list?.find(m => m.id === e.config.mappingId)?.name).filter(Boolean).join(', ');

  const cfg = settingsOf(model);
  // --- at the start: the reset of the worker -----------------------------------------
  if (cells) engine('start.cells', 'Give every cell its first values', 'reset', { detail: 'the default value of each attribute, or the saved board' });
  if (agents) {
    const none = cfg?.seedPattern === 'none', count = Math.floor(cbNum(cfg, 'seedCount')), bonds = resolveMaxBonds(cfg);
    engine('start.room', 'Make room', 'reset', { detail: `for ${many(cbNum(cfg, 'maxAgents'), 'agent')}${bonds > 0 ? ` with up to ${many(bonds, 'bond')} each` : ''}` });
    engine('start.agents', 'Place the first agents', 'reset', {
      state: none ? 'off' : count < 1 ? 'idle' : 'on', why: none ? [{ fact: 'noSeeds' }] : count < 1 ? [{ low: 'seedCount' }] : [],
      detail: `${many(count, 'agent')}, ${cfg?.seedPattern === 'scatter' ? 'scattered over the world' : 'close together in the middle'}, or the saved board`,
    });
  }
  if (cells) {
    yours('init.cell', 'reset', () => 'once for each cell');
    yours('init.grid', 'reset', () => 'once for the whole grid');
  }
  if (agents) yours('init.agent', 'reset', () => 'once, for example to make the first agents');

  // --- each generation: before agents and cells ---------------------------------------
  // One value of an indicator that a rule reads is an indicator of its own for the engines.
  const use = ruleUse(model), measured = planRuleMeasures(engineIndicators(model), use, model.attributes, model.agentAttributes);
  const names = [...new Set(measured.map(m => model.indicators!.find(i => i.id === m.of)!.name))].join(', ');
  const cost = [
    ...(measured.some(m => m.attrId && !m.agents) ? ['one more pass over the cells for each attribute that is counted (on WebGPU also a wait for the graphics card)'] : []),
    ...(measured.some(m => m.agents) ? ['one more pass over the agents for each attribute that is counted'] : []),
    ...(measured.some(m => m.metric) ? ['one more walk over the bonds'] : []),
  ].join(' and ');
  engine('indicators.rules', 'Measure the indicators that rules read', 'generation', measured.length === 0 ? { state: 'off', why: [{ fact: 'notRead' }] }
    : { detail: `${names} · cost: ${cost}, ${use.reads.length > 0 ? 'every generation' : 'in the generations a periodic event runs'}` });
  const sets = use.sets.map(id => model.attributes.find(a => a.id === id)!.name).join(', ');
  const wholeModel = (each: string) => (evs: RuleEvent[]): string => `once for ${each}, ${evs.map(cadence).join(' and ')}${sets ? ` · sets ${sets}, for everything after it` : ''}`;
  if (cells) yours('periodic.grid', 'generation', wholeModel('the whole grid'));
  if (agents) yours('periodic.agent', 'generation', wholeModel('all agents together'));

  if (agents) describeAgents();
  if (cells) describeCells();

  // --- for each picture ----------------------------------------------------------------
  const shown = (model.indicators ?? []).filter(i => i.kind === 'linked' || i.kind === 'graph');
  const sums = shown.some(i => i.kind === 'linked' && i.accumulationMode === 'accumulated' && !['rows', 'columns', 'layers'].includes(i.xAxis ?? ''));
  engine('indicators', 'Measure the indicators', 'frame', shown.length === 0 ? { state: 'off', why: [{ fact: 'noIndicators' }] }
    : { detail: `${shown.map(i => i.name).join(', ')}${sums ? ' · those that add up are measured in every generation' : ''}` });
  /** A mapping can be made from an attribute and have an event too: then the event paints over it. */
  const colors = (id: string, title: string, list: CAModel['mappings'] | undefined): void => {
    const linked = (list ?? []).filter(m => m.isAttributeToColor && m.linked && m.linkedAttributeId);
    engine(id, title, 'frame', linked.length === 0 ? { state: 'off', why: [{ fact: 'noViews' }] } : { detail: `for ${linked.map(m => m.name).join(', ')}` });
  };
  if (cells) {
    colors('color.cells', 'Color the cells by an attribute', model.mappings);
    yours('color.cellsRule', 'frame', mapped(model.mappings));
  }
  if (agents) {
    colors('color.agents', 'Color the agents by an attribute', model.agentMappings);
    yours('color.agentsRule', 'frame', mapped(model.agentMappings));
    engine('draw.agents', 'Draw the agents', 'frame', { detail: `in the colors of a mapping, or as ${nodeName('setCellLooks')} says in the rules` });
  }
  if (cells) yours('paint.cells', 'paint', mapped(model.mappings));
  if (agents) yours('paint.agents', 'paint', mapped(model.agentMappings));
  return out;

  function describeAgents(): void {
    const { motion, bonds, growth, age, forces, velocity } = agentSettings(model), choices = model.centerBased?.choices ?? {};
    const low = lowNumbers(model), lost = withoutEffect(model), room = resolveMaxBonds(cfg), charge = usesCharge(cfg), global = usesGlobalCharge(cfg);
    const sync = cfg?.agentUpdateMode === 'sync', N = (k: Parameters<typeof cbNum>[1]): string => num(cbNum(cfg, k));
    const count = countedInRange(model);
    const presentation = ((t): boolean => t.applicable && t.presentational)(analyzeGeometryTaint(model));
    const from = out.length;

    /** `off`: why the model does not have it. `idle`: why it does nothing. */
    const phase = (id: string, title: string, off: Why | false, idle: (Why | false | undefined)[], rest: Rest = {}): void => {
      const why = off ? [off] : idle.filter(w => !!w);
      engine(id, title, 'generation', { ...rest, why, state: off ? 'off' : why.length > 0 ? 'idle' : 'on', reasons: off ? [] : rest.reasons ?? [] });
    };
    const noForce: Why | false = motion.byHand && motion.value !== 'force' && { byHand: 'motion' };
    const lowIs = (...what: LowNumber[]): Why | undefined => { const is = Object.values(low).find(l => what.includes(l)); return is && { low: is }; };
    const noBonds: Why | undefined = bonds.value === 'off' && bonds.byHand ? { byHand: 'bonds' } : bonds.value !== 'off' && room < 1 ? { low: 'maxBonds' } : undefined;
    const uses = (...types: string[]): AgentReason[] => because(model, n => types.includes(n.type));
    const physics = (...on: ('collision' | 'attraction' | 'charge')[]): AgentReason[] =>
      on.filter(p => (p === 'collision' ? choices.collision : choices[p])).map(p => ({ physics: p }));

    phase('agent.forceReset', 'Forget the forces of the last generation', motion.value !== 'force' && (motion.byHand ? { byHand: 'motion' } : { nodes: ['applyForce'] }), [], { step: 'agent.integrate' });
    const looking = agentSearches(model).length > 0, helped = [...count, ...physics('collision', 'attraction', 'charge')];
    const bins = binReach(model), again = helped.length > 0 && motion.value !== 'static';
    phase('agent.spatialHash', 'Find who is near whom', !looking && helped.length === 0 && { fact: 'noLooking' }, [], {
      reasons: helped,
      detail: `${looking && bins > 0 ? `for the rules, fastest around a radius of ${num(bins)}` : 'for the physics'}${charge && !global ? `, with charge up to ${num(chargeMaxDistOf(cfg))}` : ''}${
        again && uses('setAgentPosition', 'setAgentRadius').length > 0 ? ' · again after your rule, which moves or resizes agents' : ''}${again && layoutIterationsOf(cfg) > 1 ? ' · again before each further round' : ''}`,
    });
    phase('agent.primeAttrs', 'Keep the attributes of the last generation', !sync && { fact: 'agentsAsync' }, [], { step: 'agent.behaviour', detail: 'so that all agents read the same' });
    const touchesCells = cells && runningNodes(model).some(n => FIELD_NODES.has(n.type));
    yours('agent.behaviour', 'generation', evs => [
      'once for each agent', sync ? 'synchronous: all read the last generation' : 'asynchronous: one after the other, each sees what the ones before it did',
      ...evs.filter(e => e.type === 'periodicStep').map(cadence), ...(touchesCells ? ['reads or changes the cells, which answer in the same generation'] : []),
    ].join(' · '));
    phase('agent.commitAttrs', 'Take over the new attributes', !sync && { fact: 'agentsAsync' }, [], { step: 'agent.behaviour' });

    phase('agent.count', 'Count neighbors', count.length === 0 && { fact: 'noCount' }, [lowIs('interactionRange')], {
      group: 'forces', reasons: count, detail: `within ${N('interactionRange')} times the distance at which two agents touch · the last count is what rules read in the next generation`,
    });
    // Apply Force and Set Velocity stand in the rule. This is where they take effect.
    const pushes = forces.filter(r => 'node' in r), written = [...pushes, ...velocity];
    const works = [...(motion.value === 'force' ? pushes : []), ...(motion.value === 'static' || low.momentum ? [] : velocity)];
    phase('agent.yours', 'Your forces and velocities', written.length === 0 && { nodes: ['applyForce', 'applyForceToAgent', 'applyForceToAgents', 'setVelocity'] },
      works.length > 0 ? [] : [noForce, lowIs('momentum')], { group: 'forces', owner: 'graph', reasons: works.length > 0 ? works : written });
    phase('agent.charge', 'Charge', !charge && { off: 'charge' }, [noForce, lowIs('chargeStrength')], {
      group: 'forces',
      detail: `strength ${num(chargeStrengthOf(cfg))} · ${global ? `global, group size ${num(chargeThetaOf(cfg))}, ${Number.isFinite(chargeGlobalMaxDistOf(cfg)) ? `up to ${num(chargeGlobalMaxDistOf(cfg))}` : 'all agents'}` : `up to ${num(chargeMaxDistOf(cfg))}`}`,
    });
    phase('agent.softCollision', 'Collision, soft', choices.collision !== 'soft' && (choices.collision ? { collision: 'positional' } : { off: 'collision' }), [noForce, lowIs('repulsionStiffness'), lowIs('interactionRange')], {
      group: 'forces', detail: `repulsion ${N('repulsionStiffness')}`,
    });
    phase('agent.attraction', 'Attraction', !choices.attraction && { off: 'attraction' }, [noForce, lowIs('adhesionStiffness'), lowIs('interactionRange', 'attractionRange')], {
      group: 'forces', detail: `strength ${N('adhesionStiffness')} · up to ${N('interactionRange')} times the distance at which two agents touch`,
    });
    phase('agent.springs', 'Springs', !choices.springs && { off: 'springs' }, [noBonds, noForce, lowIs('bondStiffness')], {
      group: 'forces', detail: `stiffness ${N('bondStiffness')} · at rest where two agents touch, unless Form Bond gives a length`,
    });
    const moves = motion.value !== 'static';
    phase('agent.integrate', 'Move the agents', !moves && lost.motion.length === 0 && (motion.byHand ? { byHand: 'motion' } : { nodes: ['applyForce', 'setVelocity'] }), [!moves && { byHand: 'motion' }], {
      group: 'forces', reasons: motion.reasons, detail: integrationFormula(cfg),
    });

    // Once, however many rounds: each round adds its part of the growth, and age is counted once.
    phase('agent.growth', 'Grow', !growth.value && growth.reasons.length === 0 && (growth.byHand ? { byHand: 'growth' } : { nodes: ['setTargetRadius', 'divideAgent'] }), [!growth.value && { byHand: 'growth' }, lowIs('growthRate')], {
      reasons: growth.reasons, detail: `the radius changes by ${N('growthRate')} until it is the target radius${moves && layoutIterationsOf(cfg) > 1 ? ', a part of it in each round' : ''}`,
    });
    phase('agent.age', 'Count their age', !age.value && { nodes: ['getAge'] }, [], { reasons: age.reasons, detail: 'one more in each generation' });
    phase('agent.positional', 'Collision, hard', choices.collision !== 'positional' && (choices.collision ? { collision: 'soft' } : { off: 'collision' }), [], {
      detail: `agents that overlap are moved apart, in ${many(Math.max(1, Math.floor(cbNum(cfg, 'positionalIterations'))), 'round')}`,
    });

    const asked = uses(...BOND_REQUEST_NODE_TYPES), dies = uses('killAgent'), divides = uses('divideAgent');
    phase('structural.drain', 'Make and break bonds', asked.length === 0 && { nodes: [...BOND_REQUEST_NODE_TYPES] }, [noBonds], {
      group: 'structural', reasons: asked, detail: `as the rules asked for, up to ${many(resolveBondRequestDepth(cfg), 'request')} of each agent`,
    });
    phase('structural.death', 'Deaths', dies.length === 0 && { nodes: ['killAgent'] }, [], { group: 'structural', reasons: dies, detail: 'their bonds break' });
    phase('structural.divide', 'Divide', divides.length === 0 && { nodes: ['divideAgent'] }, [], { group: 'structural', reasons: divides, detail: describeDivision(model) });
    yours('agent.divisionEvent', 'event', () => 'once for each daughter · bonds that it asks for are made right after it', divides.length === 0 ? [{ nodes: ['divideAgent'] }] : [], 'structural');
    phase('structural.autoBond', 'Bond by distance', !choices.springs ? { off: 'springs' } : !model.centerBased?.autoBond && { off: 'autoBond' }, [noBonds], {
      group: 'structural', detail: `made below ${N('formDistance')} times the distance at which two agents touch, broken beyond ${N('breakDistance')} times`,
    });
    phase('structural.sweep', 'Drop bonds to agents that are gone', bonds.value === 'off' && (bonds.byHand ? { byHand: 'bonds' } : { nodes: ['formBond'] }), [noBonds], { group: 'structural', step: 'structural.drain' });
    const sprites = uses('setAgentSprite'), pictures = model.sprites?.length ?? 0;
    phase('agent.sprites', 'Next picture of the sprites', sprites.length === 0 && { nodes: ['setAgentSprite'] }, [pictures === 0 && { fact: 'noSprites' }], { reasons: sprites, detail: 'they only move while the simulation runs' });

    if (presentation) for (const p of out.slice(from)) if (PRESENTATION_PHASE_IDS.has(p.id)) p.presentation = true;
  }

  function describeCells(): void {
    const oneByOne = model.properties.updateMode === 'asynchronous', scheme = model.properties.asyncScheme ?? 'random-order';
    engine('cell.asyncOrder', 'Choose the order of the cells', 'generation', oneByOne
      ? { detail: scheme === 'cyclic' ? 'the same order in each generation' : scheme === 'random-independent' ? 'each time any cell, so some come twice and some not at all' : 'at random, each cell once' }
      : { state: 'off', why: [{ fact: 'sync' }] });
    yours('cell.step', 'generation', () => `once for each cell · ${oneByOne ? 'asynchronous: one after the other, each sees what the ones before it did' : 'synchronous: all read the last generation'}`);
    const wanted = !!model.properties.skipIsolatedEmpty?.enabled;
    const not: Why | false = !wanted ? { fact: 'skipOff' } : !sparseSteppingEnabled(model) ? { fact: 'skipUnfit' } : resolveEngines(model).grid.resolved === 'webgpu' && { fact: 'skipOnGpu' };
    engine('cell.sparse', 'Skip isolated empty cells', 'generation', not ? { state: wanted ? 'idle' : 'off', why: [not] } : { detail: 'only cells near one that is not empty are calculated, with the same result' });
    engine('cell.swap', 'Take over the new cells', 'generation', { step: 'cell.step', ...(oneByOne ? { state: 'off', why: [{ fact: 'async' }] } : { detail: 'what was written is what the next generation reads' }) });
  }
}

function describeDivision(model: CAModel): string {
  const specs = runningNodes(model).filter(n => n.type === 'divideAgent').map(n => dividePartitionFromConfig(n.config as Record<string, string>, model));
  const by = { tension: 'by the direction of the pull', alternate: 'in turns', byBondAttribute: 'by a bond attribute' };
  const joined = { auto: 'if it had any', always: 'always', never: 'never' };
  const of = <T extends string>(list: T[], text: Record<T, string>): string => [...new Set(list)].map(x => text[x]).join(' or ');
  return `the daughters share the bonds of the mother ${of(specs.map(s => s.mode), by)} · bond between them: ${of(specs.map(s => s.daughterBond), joined)}`;
}
