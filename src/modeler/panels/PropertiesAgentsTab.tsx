import type { ReactNode } from 'react';
import { useModel } from '../../model/ModelContext';
import type { AgentChoices, CenterBasedConfig } from '../../model/types';
import {
  BOND_REQUEST_DEPTH_MAX, cbNum, CENTER_BASED_DEFAULTS, chargeMaxDistOf, chargeRangeOf, chargeThetaOf,
  effectiveAgentDt, layoutIterationsOf, MAX_CHARGE_THETA, MAX_LAYOUT_ITERATIONS, MIN_CHARGE_THETA,
} from '../../model/centerBased';
import { countsInRange, hiddenStiffness, numbersInUse } from '../../model/agentEffects';
import { agentSettings, settingsOf } from '../../model/agentSettings';
import { NumberField } from '../vpl/widgets/InlineWidgets';
import { MOTION_NAME, whyText } from '../../model/ruleNames';
import { AgentRulesSection, type NumberRow } from './AgentRulesSection';
import { CheckRow, Field, FieldRow, Hint, LinkButton, Section, Segmented, SubBlock } from './propertiesWidgets';
import styles from './PanelContent.module.css';

/**
 * Properties › Agents, while the model has agents: what the rules use (AgentRulesSection), the
 * physics one can add to them, how agents move, how they start, and limits. A number is there
 * while the engine reads it (`numbersInUse`), below what it belongs to.
 */
export function PropertiesAgentsTab() {
  const { model, updateCenterBased } = useModel();
  const cfg = settingsOf(model), choices = model.centerBased?.choices ?? {}, used = numbersInUse(model);
  const { motion, bonds } = agentSettings(model), force = motion.value === 'force';
  const choose = (changes: AgentChoices, more: Partial<CenterBasedConfig> = {}) =>
    updateCenterBased({ ...more, choices: without({ ...choices, ...changes }) });
  const row: NumberRow = (k, label, title, limits) => used.has(k) && (
    <div data-setting={k}>
      <FieldRow label={label} title={title}>
        <NumberField className={`${styles.numberInput} ${styles.numSmall}`} value={cbNum(cfg, k as 'maxAgents')} onNumber={n => updateCenterBased({ [k]: n })} {...limits} />
      </FieldRow>
    </div>
  );
  const own = (label: string, title: string, field: ReactNode) => <FieldRow label={label} title={title}>{field}</FieldRow>;
  const small = `${styles.numberInput} ${styles.numSmall}`;

  /** A kind of physics that starts with a strength of 0 would do nothing. */
  const strength = (k: keyof typeof START, on: boolean): Partial<CenterBasedConfig> => (on && cbNum(cfg, k) === 0 ? { [k]: START[k] } : {});
  const collision = choices.collision ?? 'off', noForces = motion.byHand && !force;
  const why = `Motion is set by hand to ${MOTION_NAME[motion.value]}, where nothing pushes or pulls. Set it to Automatic or Force to use this.`;
  const idle = (on: boolean) => on && !force && <Hint warn>⚠ Without effect: Motion is set by hand to {MOTION_NAME[motion.value]}.</Hint>;
  const noBonds = bonds.byHand && bonds.value === 'off';
  const range = chargeRangeOf(cfg), pattern = cfg?.seedPattern ?? 'compact', noSeeds = pattern === 'none';
  const step = effectiveAgentDt(cfg), hidden = hiddenStiffness(model), stiff = (['repulsionStiffness', 'bondStiffness'] as const).filter(k => cbNum(cfg, k) > 0);

  return (
    <>
      <AgentRulesSection model={model} choose={choose} row={row} />

      <Section id="agents.physics" title="Physics you can add">
        <div className={styles.fieldGroup}>
          <div data-setting="collision">
            <FieldRow label="Collision" title={'What happens when agents overlap.\n\n• Soft: a force pushes them apart.\n• Hard: they are moved apart at the end of the step, so they hardly overlap.'}>
              <select
                className={`${styles.selectInput} ${styles.selectSmall}`} aria-label="Collision" value={collision}
                onChange={e => { const v = e.target.value; choose({ collision: v === 'soft' || v === 'positional' ? v : undefined }, strength('repulsionStiffness', v === 'soft')); }}
              >
                <option value="off">Off</option>
                <option value="soft" disabled={noForces && collision !== 'soft'} title={noForces ? why : undefined}>Soft</option>
                <option value="positional">Hard</option>
              </select>
            </FieldRow>
            {idle(collision === 'soft')}
            <SubBlock>
              {row('repulsionStiffness', 'Repulsion', 'How strongly agents that overlap push each other apart.', { min: 0, step: 0.1 })}
              {!choices.attraction && !countsInRange(model) && row('interactionRange', 'Interaction range', 'Below 1, only agents that overlap by more push each other apart.', { min: 1, step: 0.1 })}
              {row('positionalIterations', 'Rounds', 'How often agents are moved apart in each step. More rounds leave less overlap in a crowd.', { min: 1, max: 16, integer: true, step: 1 })}
            </SubBlock>
          </div>

          <div data-setting="attraction">
            <CheckRow
              checked={!!choices.attraction} disabled={!choices.attraction && noForces} label="Attraction"
              onChange={on => choose({ attraction: on }, strength('adhesionStiffness', on))}
              title={!choices.attraction && noForces ? why : 'Agents that touch stick together. Agents with a bond are not affected.'}
            />
            {idle(!!choices.attraction)}
            {choices.attraction && (
              <SubBlock>
                {row('adhesionStiffness', 'Strength', 'How strongly agents that touch stick together.', { min: 0, step: 0.1 })}
                {row('interactionRange', 'Interaction range', `How far it reaches, as a multiple of the distance at which two agents touch.${countsInRange(model) ? ' Neighbor Density without a radius counts within the same range.' : ''}`, { min: 1, step: 0.1 })}
              </SubBlock>
            )}
          </div>

          <div data-setting="charge">
            <CheckRow
              checked={!!choices.charge} disabled={!choices.charge && noForces} label="Charge"
              onChange={on => choose({ charge: on }, strength('chargeStrength', on))}
              title={!choices.charge && noForces ? why : 'All agents push or pull each other over a distance, for example to spread out a graph.'}
            />
            {idle(!!choices.charge)}
            {choices.charge && force && (
              <SubBlock>
                {own('Reach', 'Cutoff: only agents that are closer than the cutoff. Global: all agents. Those far away are taken together in groups, which is a bit less exact but always gives the same result.',
                  <select className={`${styles.selectInput} ${styles.selectSmall}`} aria-label="Reach of the charge" value={range} onChange={e => updateCenterBased({ chargeRange: e.target.value === 'global' ? 'global' : 'cutoff' })}>
                    <option value="cutoff">Cutoff</option>
                    <option value="global">Global</option>
                  </select>)}
                {row('chargeStrength', 'Strength', 'Below 0 agents push each other away, above 0 they pull. f = k·(1/(1+d²) − 1/(1+cutoff²))·d', { step: 0.5 })}
                {own('Cutoff', range === 'global'
                  ? 'Agents farther apart than this do not count. Empty: all agents count.'
                  : 'Agents farther apart than this do not count. A larger one costs more time in each step; Global is for a graph that grows beyond it. Clear the field for the default.',
                <NumberField
                  className={small} min={0} step={1} placeholder={range === 'global' ? 'none' : undefined}
                  value={range === 'global' ? cfg?.chargeMaxDist || undefined : chargeMaxDistOf(cfg)}
                  onNumber={n => updateCenterBased({ chargeMaxDist: n })} onClear={() => updateCenterBased({ chargeMaxDist: undefined })}
                />)}
                {range === 'global' && own('Group size', 'How large a group may be compared to its distance (θ). Smaller is more exact and slower. Clear the field for the default.',
                  <NumberField className={small} value={chargeThetaOf(cfg)} onNumber={n => updateCenterBased({ chargeTheta: n })} onClear={() => updateCenterBased({ chargeTheta: undefined })} min={MIN_CHARGE_THETA} max={MAX_CHARGE_THETA} step={0.1} />)}
              </SubBlock>
            )}
          </div>

          <div data-setting="springs">
            <CheckRow
              checked={!!choices.springs} disabled={!choices.springs && noBonds} label="Springs"
              onChange={on => choose({ springs: on }, strength('bondStiffness', on))}
              title={!choices.springs && noBonds
                ? 'Bonds are set by hand to None. Set them to Automatic or On to use this.'
                : 'Bonded agents hold each other at a distance. Without springs, a bond is only a connection that rules can use.'}
            />
            {choices.springs && (noBonds
              ? <Hint warn>⚠ Without effect: Bonds are set by hand to None.</Hint>
              : !force && <Hint warn>⚠ They pull nothing: Motion is set by hand to {MOTION_NAME[motion.value]}.</Hint>)}
            {choices.springs && !noBonds && (
              <SubBlock>
                {row('bondStiffness', 'Stiffness', 'How strongly a stretched or pressed bond pulls back. A bond that Form Bond makes can have its own. The rest length comes from Form Bond, or is the distance at which the two agents touch.', { min: 0, step: 0.1 })}
                <CheckRow
                  checked={!!model.centerBased?.autoBond} onChange={on => updateCenterBased({ autoBond: on })} label="Bond by distance"
                  title="Agents that come close enough get a bond, and it breaks when they are too far apart. No rule is needed for that."
                />
                {row('formDistance', 'Bond closer than', 'As a multiple of the distance at which the two agents touch.', { min: 1, step: 0.05 })}
                {row('breakDistance', 'Break beyond', 'As a multiple of the distance at which the two agents touch. Larger than the one above, or bonds would come and go.', { min: 1, step: 0.05 })}
              </SubBlock>
            )}
          </div>
        </div>
      </Section>

      {motion.value !== 'static' && (
        <Section id="agents.motion" title="How they move">
          <div className={styles.fieldGroup}>
            {row('momentum', 'Momentum', 'How much of its velocity an agent keeps in each step: 0 stops it at once, 0.9 lets it glide, 0.999 is nearly without friction. If agents get faster and faster, lower it.', { min: 0, max: 0.999, step: 0.05 })}
            {row('maxSpeed', 'Max speed', 'No agent moves farther in one step. 0 is no limit.', { min: 0, step: 0.1 })}
            {row('timeStep', 'Time step', `How much a force changes in one step. More than ${short(step.bound)} is not stable with the stiffness of this model, so that is the most that is used.`, { min: 0.001, step: 0.05 })}
            {used.has('timeStep') && step.clamped && (
              <Hint>
                {short(step.dt)} is used, the most that is stable with {stiff.map(k => `${STIFF[k]} ${short(cbNum(cfg, k))}`).join(' and ')}.
                {hidden.map(({ number, although }) => <span key={number}> {STIFF[number]} counts although {whyText(model, although)}. <LinkButton onClick={() => updateCenterBased({ [number]: 0 })} title={`Set ${STIFF[number]} to 0`}>Leave it out</LinkButton></span>)}
              </Hint>
            )}
            {row('drag', 'Drag', 'How hard it is to push an agent: a force changes its velocity by force × time step / drag.', { min: 0.01, step: 0.1 })}
          </div>
        </Section>
      )}

      <Section id="agents.start" title="Start" startsClosed>
        <div className={styles.fieldGroup}>
          <Field label="Seed pattern" title="Where Reset puts the first agents.">
            <Segmented
              ariaLabel="Seed pattern"
              value={pattern}
              onChange={v => updateCenterBased({ seedPattern: v })}
              options={[
                { value: 'compact', label: 'Compact', title: 'Close together in the middle.' },
                { value: 'scatter', label: 'Scatter', title: 'At random places in the whole world.' },
                { value: 'none', label: 'None', title: 'None. The Agent Init Event or the brush makes them.' },
              ]}
            />
          </Field>
          <FieldRow label="Seed count" muted={noSeeds} title={noSeeds ? 'Seed pattern is None, so Reset makes no agents. Choose Compact or Scatter to use this number.' : 'How many agents there are after Reset.'}>
            <NumberField className={small} value={cbNum(cfg, 'seedCount')} min={0} integer disabled={noSeeds} onNumber={n => updateCenterBased({ seedCount: n })} />
          </FieldRow>
          {row('defaultRadius', 'Default radius', 'The radius of these agents, and of those that the brush adds.', { min: 0.01, step: 0.1 })}
        </div>
      </Section>

      <Section id="agents.limits" title="Limits and solver" startsClosed>
        <div className={styles.fieldGroup}>
          {row('maxAgents', 'Max agents', 'There is room for this many. When it is full, no new agents are made, and a message says so. A new number starts the simulation again.', { min: 1, integer: true })}
          {row('maxBonds', 'Max bonds / agent', 'There is room for this many bonds at each agent. A new number starts the simulation again.', { min: 1, integer: true })}
          {row('bondRequestDepth', 'Bond requests / agent / step', 'How many bonds the rule of one agent can make, break or move in one step. When it is more, the rest is left out, and a message says so. A new number starts the simulation again.', { min: 1, max: BOND_REQUEST_DEPTH_MAX, integer: true })}
          {used.has('layoutIterations') && own('Layout iterations', force
            ? 'How often agents are moved in each generation. More rounds bring a graph or a tissue to rest sooner. Rules, age, growth, bonds, division and death still happen once.'
            : 'How often the velocity is added to the position in each generation. Rules, age, growth, bonds, division and death still happen once.',
          <NumberField className={small} value={layoutIterationsOf(cfg)} onNumber={n => updateCenterBased({ layoutIterations: n })} min={1} max={MAX_LAYOUT_ITERATIONS} integer step={1} />)}
        </div>
      </Section>
    </>
  );
}

const short = (n: number): string => String(Number(n.toPrecision(3)));
const START = { repulsionStiffness: CENTER_BASED_DEFAULTS.repulsionStiffness, adhesionStiffness: 0.4, bondStiffness: CENTER_BASED_DEFAULTS.bondStiffness, chargeStrength: CENTER_BASED_DEFAULTS.chargeStrength };
const STIFF = { repulsionStiffness: 'Repulsion', bondStiffness: 'Bond stiffness' };

/** Only what is chosen: automatic and off are not there. */
function without(choices: AgentChoices): AgentChoices {
  const { collision, charge, attraction, springs, motion, bonds, growth } = choices;
  return {
    ...(collision ? { collision } : {}), ...(charge ? { charge } : {}), ...(attraction ? { attraction } : {}), ...(springs ? { springs } : {}),
    ...(motion ? { motion } : {}), ...(bonds === undefined ? {} : { bonds }), ...(growth === undefined ? {} : { growth }),
  };
}
