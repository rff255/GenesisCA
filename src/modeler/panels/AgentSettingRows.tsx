import { useContext, type ReactNode } from 'react';
import { useModel } from '../../model/ModelContext';
import type { AgentChoices, BondsMode, CAModel, CenterBasedConfig, MotionMode } from '../../model/types';
import {
  BOND_REQUEST_DEPTH_MAX, cbNum, CENTER_BASED_DEFAULTS, chargeMaxDistOf, chargeRangeOf, chargeThetaOf,
  effectiveAgentDt, layoutIterationsOf, MAX_CHARGE_THETA, MAX_LAYOUT_ITERATIONS, MIN_CHARGE_THETA,
} from '../../model/centerBased';
import { countsInRange, hiddenStiffness, lowNumbers, numbersInUse, ownerOf, stoppedBy, withoutEffect, type AgentNumber, type LowNumber, type NumberOwner } from '../../model/agentEffects';
import { agentSettings, settingsOf, type AgentSetting } from '../../model/agentSettings';
import { lowText, MOTION_NAME, whyText } from '../../model/ruleNames';
import { NumberField } from '../vpl/widgets/InlineWidgets';
import { Reasons, SettingsAt } from './RuleLink';
import { CheckRow, Field, FieldRow, Hint, LinkButton, Segmented, SubBlock } from './propertiesWidgets';
import styles from './PanelContent.module.css';

/**
 * THE SETTINGS OF THE AGENTS AS ROWS, one component for each thing that has some. `Numbers` shows
 * the numbers that belong to a step of the generation (`ownerOf`), so whoever shows the steps
 * shows each number once. A number is there while the engine reads it, and says below itself
 * when it is so low that nothing happens.
 */

/** Change a setting. `choose` is for the menus and boxes: what is chosen, and numbers with it. */
function useEdit() {
  const { model, updateCenterBased: update } = useModel();
  const choose = (changes: AgentChoices, more: Partial<CenterBasedConfig> = {}): void =>
    update({ ...more, choices: without({ ...model.centerBased?.choices, ...changes }) });
  return { model, cfg: settingsOf(model), choices: model.centerBased?.choices ?? {}, update, choose };
}
/** Only what is chosen: automatic and off are not there. */
function without(choices: AgentChoices): AgentChoices {
  const { collision, charge, attraction, springs, motion, bonds, growth } = choices;
  return {
    ...(collision ? { collision } : {}), ...(charge ? { charge } : {}), ...(attraction ? { attraction } : {}), ...(springs ? { springs } : {}),
    ...(motion ? { motion } : {}), ...(bonds === undefined ? {} : { bonds }), ...(growth === undefined ? {} : { growth }),
  };
}

// --- the numbers ------------------------------------------------------------------

interface NumberRow {
  label: string;
  title: string;
  limits?: { min?: number; max?: number; step?: number; integer?: boolean };
}
/** In the order in which they stand below each other. */
const ROWS: Record<Exclude<AgentNumber, 'seedCount'>, NumberRow | ((model: CAModel, owner: NumberOwner) => NumberRow)> = {
  maxAgents: { label: 'Max agents', title: 'There is room for this many. When it is full, no new agents are made, and a message says so. A new number starts the simulation again.', limits: { min: 1, integer: true } },
  maxBonds: { label: 'Max bonds / agent', title: 'There is room for this many bonds at each agent. A new number starts the simulation again.', limits: { min: 1, integer: true } },
  bondRequestDepth: { label: 'Bond requests / agent / step', title: 'How many bonds the rule of one agent can make, break or move in one step. When it is more, the rest is left out, and a message says so. A new number starts the simulation again.', limits: { min: 1, max: BOND_REQUEST_DEPTH_MAX, integer: true } },
  defaultRadius: { label: 'Default radius', title: 'The radius of these agents, and of those that the brush adds.', limits: { min: 0.01, step: 0.1 } },
  layoutIterations: model => ({
    label: 'Layout iterations',
    title: settingsOf(model)?.agentCapabilities.motion === 'force'
      ? 'How often agents are moved in each generation. More rounds bring a graph or a tissue to rest sooner. Rules, age, growth, bonds, division and death still happen once.'
      : 'How often the velocity is added to the position in each generation. Rules, age, growth, bonds, division and death still happen once.',
    limits: { min: 1, max: MAX_LAYOUT_ITERATIONS, integer: true, step: 1 },
  }),
  momentum: { label: 'Momentum', title: 'How much of its velocity an agent keeps in each step: 0 stops it at once, 0.9 lets it glide, 0.999 is nearly without friction. If agents get faster and faster, lower it.', limits: { min: 0, max: 0.999, step: 0.05 } },
  maxSpeed: { label: 'Max speed', title: 'No agent moves farther in one step. 0 is no limit.', limits: { min: 0, step: 0.1 } },
  timeStep: model => ({ label: 'Time step', title: `How much a force changes in one step. More than ${short(effectiveAgentDt(settingsOf(model)).bound)} is not stable with the stiffness of this model, so that is the most that is used.`, limits: { min: 0.001, step: 0.05 } }),
  drag: { label: 'Drag', title: 'How hard it is to push an agent: a force changes its velocity by force × time step / drag.', limits: { min: 0.01, step: 0.1 } },
  growthRate: { label: 'Growth rate', title: 'How much the radius changes in each step, until it is the target radius.', limits: { min: 0, step: 0.01 } },
  repulsionStiffness: { label: 'Repulsion', title: 'How strongly agents that overlap push each other apart.', limits: { min: 0, step: 0.1 } },
  adhesionStiffness: { label: 'Strength', title: 'How strongly agents that touch stick together.', limits: { min: 0, step: 0.1 } },
  interactionRange: (model, owner) => ({
    label: 'Interaction range',
    title: owner === 'agent.attraction' ? `How far it reaches, as a multiple of the distance at which two agents touch.${countsInRange(model) ? ' Neighbor Density without a radius counts within the same range.' : ''}`
      : owner === 'agent.count' ? 'Neighbor Density without a radius counts the agents within this many times the distance at which two agents touch.'
        : 'Below 1, only agents that overlap by more push each other apart.',
    limits: { min: 1, step: 0.1 },
  }),
  positionalIterations: { label: 'Rounds', title: 'How often agents are moved apart in each step. More rounds leave less overlap in a crowd.', limits: { min: 1, max: 16, integer: true, step: 1 } },
  chargeStrength: { label: 'Strength', title: 'Below 0 agents push each other away, above 0 they pull. f = k·(1/(1+d²) − 1/(1+cutoff²))·d', limits: { step: 0.5 } },
  chargeMaxDist: model => ({ label: 'Cutoff', title: chargeRangeOf(settingsOf(model)) === 'global'
    ? 'Agents farther apart than this do not count. Empty: all agents count.'
    : 'Agents farther apart than this do not count. A larger one costs more time in each step; Global is for a graph that grows beyond it. Clear the field for the default.', limits: { min: 0, step: 1 } }),
  chargeTheta: { label: 'Group size', title: 'How large a group may be compared to its distance (θ). Smaller is more exact and slower. Clear the field for the default.', limits: { min: MIN_CHARGE_THETA, max: MAX_CHARGE_THETA, step: 0.1 } },
  bondStiffness: (_, owner) => (owner === 'agent.springs'
    ? { label: 'Stiffness', title: 'How strongly a stretched or pressed bond pulls back. A bond that Form Bond makes can have its own. The rest length comes from Form Bond, or is the distance at which the two agents touch.', limits: { min: 0, step: 0.1 } }
    : { label: 'Bond stiffness', title: 'How much a stretched bond counts when Divide Agent looks for its direction. The bonds pull nothing now.', limits: { min: 0, step: 0.1 } }),
  formDistance: { label: 'Bond closer than', title: 'As a multiple of the distance at which the two agents touch.', limits: { min: 1, step: 0.05 } },
  breakDistance: { label: 'Break beyond', title: 'As a multiple of the distance at which the two agents touch. Larger than the one above, or bonds would come and go.', limits: { min: 1, step: 0.05 } },
};
const ORDER = Object.keys(ROWS) as (keyof typeof ROWS)[];
/** Said beside the menus of Motion and Bonds, with links. */
const SAID_ABOVE: ReadonlySet<LowNumber> = new Set(['momentum', 'maxBonds']);
/** Not a warning: it still does something, or nothing depends on it. */
const NO_WARNING: ReadonlySet<LowNumber> = new Set(['someBondStiffness', 'weightOfBonds']);

/** The numbers of one step that the engine reads now. */
export function Numbers({ of }: { of: NumberOwner }) {
  const { model, cfg, update } = useEdit(), used = numbersInUse(model), low = lowNumbers(model), { said } = useContext(SettingsAt);
  const value = (k: AgentNumber): number | undefined => (k === 'layoutIterations' ? layoutIterationsOf(cfg) : k === 'chargeTheta' ? chargeThetaOf(cfg)
    : k !== 'chargeMaxDist' ? cbNum(cfg, k as 'maxAgents') : chargeRangeOf(cfg) === 'global' ? cfg?.chargeMaxDist || undefined : chargeMaxDistOf(cfg));
  return ORDER.filter(k => used.has(k) && ownerOf(k, model) === of).map(k => {
    const found = ROWS[k], { label, title, limits } = typeof found === 'function' ? found(model, of) : found, is = low[k];
    return (
      <div key={k} data-setting={k}>
        <FieldRow label={label} title={title}>
          <NumberField
            className={`${styles.numberInput} ${styles.numSmall}`} value={value(k)} {...limits}
            placeholder={k === 'chargeMaxDist' && chargeRangeOf(cfg) === 'global' ? 'none' : undefined}
            onNumber={n => update({ [k]: n })} onClear={k === 'chargeMaxDist' || k === 'chargeTheta' ? () => update({ [k]: undefined }) : undefined}
          />
        </FieldRow>
        {is && !SAID_ABOVE.has(is) && !said?.some(w => 'low' in w && w.low === is) && (NO_WARNING.has(is) ? <Hint>{lowText(is)}.</Hint> : <Hint warn>⚠ {lowText(is)}.</Hint>)}
        {k === 'timeStep' && <StableStep />}
      </div>
    );
  });
}

const short = (n: number): string => String(Number(n.toPrecision(3)));
const STIFF = { repulsionStiffness: 'Repulsion', bondStiffness: 'Bond stiffness' };
/** The time step has a limit, which also counts the stiffness of what is off. */
function StableStep() {
  const { model, cfg, update } = useEdit(), step = effectiveAgentDt(cfg);
  if (!step.clamped) return null;
  const stiff = (['repulsionStiffness', 'bondStiffness'] as const).filter(k => cbNum(cfg, k) > 0);
  return (
    <Hint>
      {short(step.dt)} is used, the most that is stable with {stiff.map(k => `${STIFF[k]} ${short(cbNum(cfg, k))}`).join(' and ')}.
      {hiddenStiffness(model).map(({ number, although }) => <span key={number}> {STIFF[number]} counts although {whyText(model, although)}. <LinkButton onClick={() => update({ [number]: 0 })} title={`Set ${STIFF[number]} to 0`}>Leave it out</LinkButton></span>)}
    </Hint>
  );
}

// --- what follows from the rules, or is set by hand -----------------------------------

/** Where the value of Motion, Bonds or Growth comes from. */
function Origin<T extends string | boolean>({ name, setting: s, text, none }: { name: 'motion' | 'bonds' | 'growth'; setting: AgentSetting<T>; text: (value: T) => string; none: string }) {
  const { model, choose } = useEdit();
  const reasons = <Reasons model={model} reasons={s.reasons} />, some = s.reasons.length > 0;
  if (!s.byHand) return <Hint>{some ? <>Because of {reasons}</> : none}</Hint>;
  const why = some && withoutEffect(model)[name].length === 0 && <><br />Automatic because of {reasons}</>; // or they are named below
  const automatic = <LinkButton onClick={() => choose({ [name]: undefined })} title="Follow the rules again">Use automatic</LinkButton>;
  return s.value === s.automatic
    ? <Hint>Set by hand, the same as automatic now. It stays if the rules change. {automatic}{why}</Hint>
    : <Hint>Set by hand. Automatic would be {text(s.automatic)}. {automatic}{why}</Hint>;
}

export function MotionRow() {
  const { model, choose } = useEdit(), { motion } = agentSettings(model), lost = withoutEffect(model), { goTo } = useContext(SettingsAt);
  return (
    <div data-setting="motion">
      <FieldRow label="Motion" title={'How agents move.\n\n• Static: only Set Agent Position moves them.\n• Velocity: they keep the velocity that a rule sets.\n• Force: what pushes and pulls them adds up.\n\nAutomatic follows your rules and the physics below. Another value stays as it is, also when the rules change.'}>
        <select
          className={`${styles.selectInput} ${styles.selectSmall}`} aria-label="Motion" value={motion.byHand ? motion.value : ''}
          onChange={e => choose({ motion: (e.target.value || undefined) as MotionMode | undefined })}
        >
          <option value="">Automatic ({MOTION_NAME[motion.automatic]})</option>
          {(['static', 'velocity', 'force'] as const).map(m => <option key={m} value={m}>{MOTION_NAME[m]}</option>)}
        </select>
      </FieldRow>
      <Origin name="motion" setting={motion} text={v => MOTION_NAME[v]} none="No rule moves the agents yet." />
      {lost.motion.length > 0 && <Hint warn>⚠ Without effect because of this: <Reasons model={model} reasons={lost.motion} /></Hint>}
      {lost.momentum.length > 0 && (
        <Hint warn>⚠ <LinkButton onClick={() => goTo(model, 'momentum')} title="Show it">Momentum ›</LinkButton> is 0, which stops the agents in each step. Without effect because of that: <Reasons model={model} reasons={lost.momentum} /></Hint>
      )}
    </div>
  );
}

export function BondsRow() {
  const { model, cfg, choose } = useEdit(), { bonds } = agentSettings(model), lost = withoutEffect(model), { goTo } = useContext(SettingsAt);
  const text = (v: BondsMode) => (v === 'off' ? 'None' : 'On');
  return (
    <div data-setting="bonds">
      <FieldRow label="Bonds" title={'Lasting connections between two agents.\n\nAutomatic: there are bonds when a rule makes, reads or needs them, or with Springs. On is for bonds that only the Glue brush makes.'}>
        <select
          className={`${styles.selectInput} ${styles.selectSmall}`} aria-label="Bonds" value={bonds.byHand ? text(bonds.value) : ''}
          onChange={e => choose({ bonds: e.target.value === '' ? undefined : e.target.value === 'On' },
            e.target.value === 'On' && cbNum(model.centerBased, 'maxBonds') < 1 ? { maxBonds: CENTER_BASED_DEFAULTS.maxBonds } : {})}
        >
          <option value="">Automatic ({text(bonds.automatic)})</option>
          <option value="None">None</option>
          <option value="On">On</option>
        </select>
      </FieldRow>
      <Origin name="bonds" setting={bonds} text={text} none="No rule needs bonds yet." />
      {lost.bonds.length > 0 && <Hint warn>⚠ Without effect because of this: <Reasons model={model} reasons={lost.bonds} /></Hint>}
      {bonds.value !== 'off' && cbNum(cfg, 'maxBonds') < 1 && (
        <Hint warn>⚠ There is room for none: set <LinkButton onClick={() => goTo(model, 'maxBonds')} title="Show it">Max bonds / agent ›</LinkButton> to 1 or more.</Hint>
      )}
    </div>
  );
}

/** Nothing while no rule needs growth and nobody switched it off. */
export function GrowthRow() {
  const { model } = useEdit(), { growth } = agentSettings(model), lost = withoutEffect(model);
  if (!growth.value && !growth.byHand) return null;
  return (
    <div data-setting="growth">
      <FieldRow label="Growth" title="The radius of an agent grows a bit in each step until it is the target radius.">
        <span className={styles.readOut}>{growth.value ? 'On' : 'Off'}</span>
      </FieldRow>
      <Origin name="growth" setting={growth} text={v => (v ? 'On' : 'Off')} none="" />
      {lost.growth.length > 0 && <Hint warn>⚠ Agents keep their size. Growth is needed by <Reasons model={model} reasons={lost.growth} /></Hint>}
      <SubBlock><Numbers of="agent.growth" /></SubBlock>
    </div>
  );
}

// --- physics that one can add ------------------------------------------------------------

const START = { repulsionStiffness: CENTER_BASED_DEFAULTS.repulsionStiffness, adhesionStiffness: 0.4, bondStiffness: CENTER_BASED_DEFAULTS.bondStiffness, chargeStrength: CENTER_BASED_DEFAULTS.chargeStrength };
/** Physics as a menu or a box: what stops it, why it cannot be added now, and its strength when it is. */
function usePhysics() {
  const edit = useEdit(), { model, cfg } = edit, stopped = stoppedBy(model), { said } = useContext(SettingsAt);
  return {
    ...edit, stopped, said,
    noForces: stopped.forces && `${whyText(model, stopped.forces)}, where nothing pushes or pulls. Set it to Automatic or Force to use this.`,
    noBonds: stopped.bonds && 'byHand' in stopped.bonds ? `${whyText(model, stopped.bonds)}. Set them to Automatic or On to use this.` : undefined,
    /** With a strength of 0 it would do nothing. */
    strength: (k: keyof typeof START, on: boolean): Partial<CenterBasedConfig> => (on && cbNum(cfg, k) === 0 ? { [k]: START[k] } : {}),
    idle: (on: boolean, what = 'Without effect'): ReactNode => on && !said && stopped.forces && <Hint warn>⚠ {what}: {whyText(model, stopped.forces)}.</Hint>,
  };
}

export function CollisionRow() {
  const { follow } = useContext(SettingsAt);
  const { choices, choose, noForces, strength, idle } = usePhysics(), collision = choices.collision ?? 'off';
  return (
    <div data-setting="collision">
      <FieldRow label="Collision" title={'What happens when agents overlap.\n\n• Soft: a force pushes them apart.\n• Hard: they are moved apart at the end of the step, so they hardly overlap.'}>
        <select
          className={`${styles.selectInput} ${styles.selectSmall}`} aria-label="Collision" value={collision}
          onChange={e => { const v = e.target.value; choose({ collision: v === 'soft' || v === 'positional' ? v : undefined }, strength('repulsionStiffness', v === 'soft')); follow?.('collision'); }}
        >
          <option value="off">Off</option>
          <option value="soft" disabled={!!noForces && collision !== 'soft'} title={noForces}>Soft</option>
          <option value="positional">Hard</option>
        </select>
      </FieldRow>
      {idle(collision === 'soft')}
      <SubBlock><Numbers of="agent.softCollision" /><Numbers of="agent.positional" /></SubBlock>
    </div>
  );
}

export function AttractionRow() {
  const { choices, choose, noForces, strength, idle } = usePhysics(), on = !!choices.attraction;
  return (
    <div data-setting="attraction">
      <CheckRow
        checked={on} disabled={!on && !!noForces} label="Attraction"
        onChange={v => choose({ attraction: v }, strength('adhesionStiffness', v))}
        title={(!on && noForces) || 'Agents that touch stick together. Agents with a bond are not affected.'}
      />
      {idle(on)}
      {on && <SubBlock><Numbers of="agent.attraction" /></SubBlock>}
    </div>
  );
}

export function ChargeRow() {
  const { cfg, choices, update, choose, stopped, noForces, strength, idle } = usePhysics(), on = !!choices.charge;
  return (
    <div data-setting="charge">
      <CheckRow
        checked={on} disabled={!on && !!noForces} label="Charge"
        onChange={v => choose({ charge: v }, strength('chargeStrength', v))}
        title={(!on && noForces) || 'All agents push or pull each other over a distance, for example to spread out a graph.'}
      />
      {idle(on)}
      {on && !stopped.forces && (
        <SubBlock>
          <FieldRow label="Reach" title="Cutoff: only agents that are closer than the cutoff. Global: all agents. Those far away are taken together in groups, which is a bit less exact but always gives the same result.">
            <select className={`${styles.selectInput} ${styles.selectSmall}`} aria-label="Reach of the charge" value={chargeRangeOf(cfg)} onChange={e => update({ chargeRange: e.target.value === 'global' ? 'global' : 'cutoff' })}>
              <option value="cutoff">Cutoff</option>
              <option value="global">Global</option>
            </select>
          </FieldRow>
          <Numbers of="agent.charge" />
        </SubBlock>
      )}
    </div>
  );
}

/** `alone`: without Bond by distance, which is a step of its own. */
export function SpringsRow({ alone = false }: { alone?: boolean }) {
  const { model, choices, choose, stopped, said, noBonds, strength, idle } = usePhysics(), on = !!choices.springs;
  return (
    <div data-setting="springs">
      <CheckRow
        checked={on} disabled={!on && !!noBonds} label="Springs"
        onChange={v => choose({ springs: v }, strength('bondStiffness', v))}
        title={(!on && noBonds) || 'Bonded agents hold each other at a distance. Without springs, a bond is only a connection that rules can use.'}
      />
      {on && stopped.bonds ? !said && <Hint warn>⚠ Without effect: {whyText(model, stopped.bonds)}.</Hint> : idle(on, 'They pull nothing')}
      {on && !stopped.bonds && (
        <SubBlock>
          <Numbers of="agent.springs" />
          {!alone && <AutoBondRow />}
        </SubBlock>
      )}
    </div>
  );
}

/** Only with springs, which hold the bonds that it makes. */
export function AutoBondRow() {
  const { model, update } = useEdit();
  return (
    <div data-setting="autoBond">
      <CheckRow
        checked={!!model.centerBased?.autoBond} onChange={v => update({ autoBond: v })} label="Bond by distance"
        title="Agents that come close enough get a bond, and it breaks when they are too far apart. No rule is needed for that."
      />
      <Numbers of="structural.autoBond" />
    </div>
  );
}

/** The physics that the model does not have, each with the step it becomes, and why it cannot be added now. */
export function useMorePhysics(): { step: string; name: string; add: () => void; not?: string }[] {
  const { model, choices, update, choose, noForces, noBonds, strength } = usePhysics();
  return [
    ...(choices.collision ? [] : [
      { step: 'agent.softCollision', name: 'Collision, soft', not: noForces || undefined, add: () => choose({ collision: 'soft' }, strength('repulsionStiffness', true)) },
      { step: 'agent.positional', name: 'Collision, hard', add: () => choose({ collision: 'positional' }) },
    ]),
    ...(choices.attraction ? [] : [{ step: 'agent.attraction', name: 'Attraction', not: noForces || undefined, add: () => choose({ attraction: true }, strength('adhesionStiffness', true)) }]),
    ...(choices.charge ? [] : [{ step: 'agent.charge', name: 'Charge', not: noForces || undefined, add: () => choose({ charge: true }, strength('chargeStrength', true)) }]),
    ...(choices.springs ? [] : [{ step: 'agent.springs', name: 'Springs', not: noBonds, add: () => choose({ springs: true }, strength('bondStiffness', true)) }]),
    ...(choices.springs && !model.centerBased?.autoBond ? [{ step: 'structural.autoBond', name: 'Bond by distance', not: noBonds, add: () => update({ autoBond: true }) }] : []),
  ];
}

// --- the first agents ----------------------------------------------------------------------

export function SeedRows() {
  const { cfg, update } = useEdit(), pattern = cfg?.seedPattern ?? 'compact', none = pattern === 'none';
  return (
    <>
      <div data-setting="seedPattern"><Field label="Seed pattern" title="Where Reset puts the first agents.">
        <Segmented
          ariaLabel="Seed pattern"
          value={pattern}
          onChange={v => update({ seedPattern: v })}
          options={[
            { value: 'compact', label: 'Compact', title: 'Close together in the middle.' },
            { value: 'scatter', label: 'Scatter', title: 'At random places in the whole world.' },
            { value: 'none', label: 'None', title: 'None. The Agent Init Event or the brush makes them.' },
          ]}
        />
      </Field></div>
      <div data-setting="seedCount">
        <FieldRow label="Seed count" muted={none} title={none ? 'Seed pattern is None, so Reset makes no agents. Choose Compact or Scatter to use this number.' : 'How many agents there are after Reset.'}>
          <NumberField className={`${styles.numberInput} ${styles.numSmall}`} value={cbNum(cfg, 'seedCount')} min={0} integer disabled={none} onNumber={n => update({ seedCount: n })} />
        </FieldRow>
      </div>
      <Numbers of="start.agents" />
    </>
  );
}
