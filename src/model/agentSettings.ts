import type {
  AgentCapabilities, AgentChoices, AgentSettingName, AgentSettings, AgentSettingsInFile, Attribute, BondsMode, CAModel, CenterBasedConfig, MotionMode, SettledModel,
} from './types';
import { completeProfile, FULL_AGENT_PROFILE } from './agentCapabilities';
import { declaredBondAttrs } from './attributeScope';
import { attractionInFile, CENTER_BASED_DEFAULTS, cbNum, resolveMaxBonds } from './centerBased';
import { runningNodes, type RulePlace, type RunningNode } from './ruleScan';
import { agentSearches, searchReach } from './searchRadii';

/**
 * THE SETTINGS OF THE AGENTS THAT FOLLOW FROM THE RULES: how agents move, whether there are
 * bonds, growth and age. A rule that uses something switches it on, so nothing has to be
 * declared. The open model only holds the choices that no rule can tell (`AgentChoices`):
 * physics, and what somebody fixed by hand.
 *
 * The compilers and the worker read SETTLED settings, with a value for everything
 * (`withAgentSettings`). A file has these too, for older apps, and says which of them are by
 * hand (`centerBasedForFile`); `withLoadedSettings` takes them back.
 */

/** Why a value follows from the rules: a node, or physics that is on. */
export type AgentReason =
  | { node: string; place: RulePlace }
  | { physics: 'collision' | 'attraction' | 'charge' | 'springs' };

export interface AgentSetting<T> {
  value: T;
  /** What the rules give. */
  automatic: T;
  /** `value` was fixed by somebody. */
  byHand: boolean;
  reasons: AgentReason[];
}

const FORCE_NODES: ReadonlySet<string> = new Set(['applyForce', 'applyForceToAgent', 'applyForceToAgents']);
const BOND_NODES: ReadonlySet<string> = new Set([
  'formBond', 'breakBond', 'rewireBond', 'transferBond', 'forEachBond', 'getBondedAgents', 'getBondDegree', 'getCurvature', 'getBondAttribute', 'setBondAttribute',
]);
export const FIELD_NODES: ReadonlySet<string> = new Set(['sampleField', 'fieldGradient', 'readCellsUnder', 'affectCellsUnder', 'secreteToField']);

const isForce = ({ type }: RunningNode): boolean => FORCE_NODES.has(type);
const setsVelocity = ({ type }: RunningNode): boolean => type === 'setVelocity';
const usesBonds = ({ type, config, feeds }: RunningNode): boolean => BOND_NODES.has(type)
  || (type === 'neighbourCensus' && config.source !== 'nearby')
  || (type === 'behaviourStep' && feeds('output_value_myBondDegree'))
  || (type === 'divideAgent' && config.daughterBond === 'always');
/** Daughters are smaller than the mother and keep her size as their target. */
const usesGrowth = ({ type }: RunningNode): boolean => type === 'setTargetRadius' || type === 'divideAgent';
const usesAge = ({ type, feeds }: RunningNode): boolean => type === 'getAge' || (type === 'behaviourStep' && feeds('output_value_myAge'));

export interface AgentSettingsOfModel {
  motion: AgentSetting<MotionMode>;
  bonds: AgentSetting<BondsMode>;
  growth: AgentSetting<boolean>;
  /** Only the rules decide it. */
  age: AgentSetting<boolean>;
  /** What pushes and pulls agents, and what gives them a velocity. */
  forces: AgentReason[];
  velocity: AgentReason[];
}

/** The nodes that run and use something. */
export const because = (model: CAModel, uses: (n: RunningNode) => boolean): AgentReason[] =>
  runningNodes(model).filter(uses).map(n => ({ node: n.type, place: n.place }));

function settle(model: CAModel, choices: AgentChoices): AgentSettingsOfModel {
  const physics = (on: Partial<Record<Extract<AgentReason, { physics: unknown }>['physics'], boolean>>): AgentReason[] =>
    (['collision', 'attraction', 'charge', 'springs'] as const).filter(p => on[p]).map(p => ({ physics: p }));
  const setting = <T,>(automatic: T, reasons: AgentReason[], hand: T | undefined): AgentSetting<T> =>
    ({ value: hand ?? automatic, automatic, byHand: hand !== undefined, reasons });

  const bondReasons = [...because(model, usesBonds), ...physics({ springs: choices.springs })];
  const kind = (on: boolean): BondsMode => (!on ? 'off' : choices.springs ? 'physics' : 'data');
  const bonds = setting(kind(bondReasons.length > 0), bondReasons, choices.bonds === undefined ? undefined : kind(choices.bonds));

  // Positional collision moves agents apart after the step, whatever moves them.
  const forces = [...because(model, isForce), ...physics({ collision: choices.collision === 'soft', attraction: choices.attraction, charge: choices.charge, springs: bonds.value === 'physics' })];
  const velocity = because(model, setsVelocity);
  const motion = setting<MotionMode>(forces.length > 0 ? 'force' : velocity.length > 0 ? 'velocity' : 'static', forces.length > 0 ? forces : velocity, choices.motion);

  const growth = because(model, usesGrowth), age = because(model, usesAge);
  return { motion, bonds, growth: setting(growth.length > 0, growth, choices.growth), age: setting(age.length > 0, age, undefined), forces, velocity };
}

/** What the settings of the agents are, and why. */
export const agentSettings = (model: CAModel): AgentSettingsOfModel => settle(model, model.centerBased?.choices ?? {});

/** The most bonds of one agent. Bonds that a rule brings come with room for them. */
const roomForBonds = (cfg: CenterBasedConfig, byHand: boolean): CenterBasedConfig['maxBonds'] =>
  (!byHand && cbNum(cfg, 'maxBonds') < 1 ? CENTER_BASED_DEFAULTS.maxBonds : cfg.maxBonds);

const lastSettings = new WeakMap<CenterBasedConfig, AgentSettings>();
function settledSettings(model: CAModel, cfg: CenterBasedConfig): AgentSettings {
  const { choices = {} } = cfg, { motion, bonds, growth, age } = settle(model, choices);
  const uses = (...types: string[]): boolean => runningNodes(model).some(n => types.includes(n.type));
  const autoBond = !!cfg.autoBond && !!choices.springs;
  const agentCapabilities: AgentCapabilities = {
    motion: motion.value, body: true, collision: choices.collision ?? 'off', charge: choices.charge ? 'on' : 'off',
    bonds: bonds.value, autoBond: autoBond && bonds.value === 'physics', growth: growth.value, lifespan: age.value,
    // Nothing reads the others while a model runs. An older app hides nodes by them, and makes
    // Velocity out of Static when `populationBirth` is on.
    division: uses('divideAgent', 'divisionEvent'), populationBirth: false, populationDeath: uses('killAgent'),
    sensing: agentSearches(model).length > 0, sensingHeadingSource: 'velocity',
    orientation: runningNodes(model).some(n => n.config.headingSource === 'facing'),
    fieldCoupling: runningNodes(model).some(n => FIELD_NODES.has(n.type)), appearance: true,
  };
  const maxBonds = bonds.value === 'off' ? cfg.maxBonds : roomForBonds(cfg, bonds.byHand);
  const settings: AgentSettings = { ...cfg, maxBonds, ...(cfg.autoBond === undefined ? {} : { autoBond }), choices, agentCapabilities, useBondingPhysics: !!choices.attraction };
  // The same object while the rules change nothing here, for whoever compares.
  const before = lastSettings.get(cfg);
  if (before && JSON.stringify(before) === JSON.stringify(settings)) return before;
  lastSettings.set(cfg, settings);
  return settings;
}

const isSettled = (model: CAModel): model is SettledModel =>
  !model.centerBased || ('choices' in model.centerBased && 'agentCapabilities' in model.centerBased);
const settled = new WeakMap<CAModel, SettledModel>();

/** The model with a value for every setting of its agents, as compilers and worker need it.
 *  A model that has them already is given back as it is. */
export function withAgentSettings(model: CAModel): SettledModel {
  if (isSettled(model)) return model;
  let done = settled.get(model);
  if (!done) {
    const cfg = model.centerBased;
    // Without `choices` it did not come through the loader: a script made it.
    done = { ...model, centerBased: cfg && settledSettings(model, cfg.choices ? cfg : settingsOfFile(model, cfg)) };
    settled.set(model, done);
  }
  return done;
}

/** The settled settings of a model. */
export const settingsOf = (model: CAModel): AgentSettings | undefined => withAgentSettings(model).centerBased;

// --- in a file ------------------------------------------------------------------

/** The settings as they are written into a file: settled, for apps from before they followed
 *  from the rules, and which are by hand. An app from before `searchBins` only finds what is
 *  within the number, so it gets the reach of the rules; this one never reads it. */
export function centerBasedForFile(model: CAModel): AgentSettingsInFile | undefined {
  const done = settingsOf(model);
  if (!done) return undefined;
  const { choices = {}, ...cfg } = done;
  const byHand = NAMES.filter(name => choices[name] !== undefined);
  return {
    ...cfg,
    ...(cfg.searchBins === 'auto' ? { neighbourQueryRadius: searchReach(model) || CENTER_BASED_DEFAULTS.neighbourQueryRadius } : {}),
    ...(byHand.length > 0 ? { byHand } : {}),
    ...(choices.springs && cfg.agentCapabilities.bonds === 'off' ? { springs: true } : {}),
  };
}
const NAMES: readonly AgentSettingName[] = ['motion', 'bonds', 'growth'];

/** The choices that a file has. A value that says the same as the rules follows them from now
 *  on. A different one stays, by hand, so that every file runs as it always did. The rules are
 *  read as drawn, also with an error in them, so a file loads the same way each time. */
function settingsOfFile(model: CAModel, file: AgentSettingsInFile): CenterBasedConfig {
  const { agentCapabilities, useBondingPhysics: _a, customForcesOnly: _b, byHand = [], springs: kept, automaticEngine, autoBond, ...cfg } = file, raw = agentCapabilities ?? {};
  const stored = completeProfile(model, file), springs = stored.bonds === 'physics' || !!kept;
  const choices: AgentChoices = {
    ...(stored.collision !== 'off' ? { collision: stored.collision } : {}),
    ...(stored.charge === 'on' ? { charge: true } : {}),
    ...(attractionInFile(file) ? { attraction: true } : {}),
    ...(springs ? { springs } : {}),
  };
  // Bonds that are on with room for none are no bonds. With attraction and bonding by distance
  // there was room for them also while they were off.
  const on = stored.bonds !== 'off' || (attractionInFile(file) && !!autoBond), room = Math.floor(cbNum(cfg, 'maxBonds')) >= 1;
  if (byHand.includes('bonds')) choices.bonds = (raw.bonds ?? stored.bonds) !== 'off';
  else if ((on && room) !== (settle(model, choices).bonds.automatic !== 'off')) choices.bonds = on;
  // By hand they need not fit together, which `completeProfile` makes them do.
  if (byHand.includes('growth')) choices.growth = raw.growth ?? stored.growth;
  else if (stored.growth !== settle(model, choices).growth.automatic) choices.growth = stored.growth;
  if (byHand.includes('motion')) choices.motion = raw.motion ?? stored.motion;
  else if (stored.motion !== settle(model, choices).motion.automatic) choices.motion = stored.motion;
  return { ...cfg, ...(automaticEngine && automaticEngine === cfg.agentTarget ? { agentTarget: 'auto' as const } : {}), ...(autoBond === undefined ? {} : { autoBond: autoBond && springs }), choices };
}

/** A model that is being loaded. One that the app made itself has its choices already. */
export const withLoadedSettings = (model: CAModel): CAModel =>
  (!model.centerBased || (model.centerBased.choices && !isSettled(model)) ? model : { ...model, centerBased: settingsOfFile(model, model.centerBased) });

// --- what the editor offers -----------------------------------------------------

/** What nodes and ports may need. A setting that follows from the rules is switched on by
 *  using it, so only one that is fixed by hand can keep anything away. */
export function offeredProfile(model: CAModel): AgentCapabilities {
  const { motion = 'force', bonds = true, growth = true } = model.centerBased?.choices ?? {};
  return { ...FULL_AGENT_PROFILE, orientation: true, charge: 'on', motion, bonds: bonds ? 'physics' : 'off', growth };
}

/** The most bonds an agent can have once a rule makes some: what a rule may ask about before. */
export function offeredMaxBonds(model: CAModel): number {
  const cfg = settingsOf(model);
  if (!cfg || cfg.choices?.bonds !== undefined) return resolveMaxBonds(cfg);
  return Math.floor(roomForBonds(cfg, false));
}

/** The bond attributes to choose from. */
export const offeredBondAttrs = (model: CAModel): Attribute[] =>
  (offeredProfile(model).bonds === 'off' ? [] : declaredBondAttrs(model));
