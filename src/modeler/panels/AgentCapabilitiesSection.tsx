import type { CSSProperties } from 'react';
import type { AgentChoices, AgentSettingName, BondsMode, CAModel, CenterBasedConfig, CollisionMode, MotionMode } from '../../model/types';
import {
  cbNum, CENTER_BASED_DEFAULTS,
  chargeStrengthOf, chargeMaxDistOf, CHARGE_MAX_DIST_REST_MULTIPLE, chargeRangeOf, chargeThetaOf,
  MIN_CHARGE_THETA, MAX_CHARGE_THETA,
  type CenterBasedNumericKey,
} from '../../model/centerBased';
import { agentSettings, type AgentReason, type AgentSetting } from '../../model/agentSettings';
import { getNodeDef } from '../vpl/nodes/registry';
import { NumberField } from '../vpl/widgets/InlineWidgets';
import { AgentSearchRow } from './AgentSearchRow';
import { Segmented, FieldRow, Hint, LinkButton, SubLabel, CheckRow, SubBlock } from './propertiesWidgets';
import styles from './PanelContent.module.css';

/**
 * Properties › Agents: how agents move, bonds and growth follow from the rules
 * (agentSettings.ts), and each says why. Choosing another value fixes it by hand; choosing
 * the one that the rules give follows them again. The physics is a choice of its own. Each
 * row has the numbers that belong to it, while it is on.
 */
export function AgentCapabilitiesSection({
  model, updateCenterBased,
}: {
  model: CAModel;
  updateCenterBased: (changes: Partial<CenterBasedConfig>) => void;
}) {
  const cb = model.centerBased;
  const choices = cb?.choices ?? {};
  const { motion, bonds, growth } = agentSettings(model);
  const forceMode = motion.value === 'force';
  const choose = (changes: AgentChoices, more: Partial<CenterBasedConfig> = {}) =>
    updateCenterBased({ ...more, choices: without({ ...choices, ...changes }) });
  const chooseBonds = (mode: BondsMode) => {
    const next: AgentChoices = { ...choices, springs: mode === 'physics', bonds: undefined }, on = mode !== 'off';
    const automatic = agentSettings({ ...model, centerBased: cb && { ...cb, choices: next } }).bonds.automatic !== 'off';
    choose({ ...next, bonds: on === automatic ? undefined : on }, {
      // Bonding by distance makes springs.
      ...(mode === 'physics' ? {} : { autoBond: false }),
      ...(on && cbNum(cb, 'maxBonds') < 1 ? { maxBonds: CENTER_BASED_DEFAULTS.maxBonds } : {}),
    });
  };
  const num = (k: CenterBasedNumericKey) => cbNum(cb, k);
  const NF = (k: CenterBasedNumericKey, opts?: { min?: number; max?: number; step?: number; integer?: boolean }) => (
    <NumberField
      className={`${styles.numberInput} ${styles.numSmall}`}
      value={num(k)}
      min={opts?.min}
      max={opts?.max}
      step={opts?.step}
      integer={opts?.integer}
      onNumber={n => updateCenterBased({ [k]: n })}
    />
  );

  /** Where the value of a setting comes from. */
  const origin = <T extends string | boolean>(name: AgentSettingName, s: AgentSetting<T>, text: (value: T) => string) => (
    <Hint>
      {s.byHand
        ? <>Set by hand. Automatic would be {text(s.automatic)}{s.reasons.length > 0 && <>, from {reasonsText(s.reasons)}</>}. <LinkButton onClick={() => choose({ [name]: undefined })} title="Follow the rules again">Use automatic</LinkButton></>
        : s.reasons.length > 0 ? <>Automatic, from {reasonsText(s.reasons)}.</> : 'Automatic: nothing in the rules needs more.'}
    </Hint>
  );

  const selStyle: CSSProperties = { flex: '0 0 auto', maxWidth: 176 };
  const collision: CollisionMode = choices.collision ?? 'off', softOn = collision === 'soft';
  const range = chargeRangeOf(cb), attractionOn = !!choices.attraction, chargeOn = !!choices.charge;
  const rangeRow = (
    <FieldRow label="Interaction range" title="× contact distance — the pair-force cutoff for repulsion and attraction. A multiplier, not a distance.">
      {NF('interactionRange', { min: 1, step: 0.1 })}
    </FieldRow>
  );

  return (
    <div className={styles.fieldGroup}>
      {/* Motion — the integrator. Static skips the force pass AND the position
          commit (Set Agent Position is the only mover); Velocity adds the
          graph-set velocity to the position with no engine force; Force
          accumulates forces into velocity (C9 / STEP 6 shipped all three). */}
      <div>
        <SubLabel>Motion</SubLabel>
        <Segmented<MotionMode>
          ariaLabel="Motion mode"
          value={motion.value}
          onChange={mode => choose({ motion: mode === motion.automatic ? undefined : mode })}
          options={[
            { value: 'static', label: 'Static', title: 'The engine never moves positions — only Set Agent Position does. No forces, no velocity integration.' },
            { value: 'velocity', label: 'Velocity', title: 'The graph sets a velocity (Set Velocity) and the engine adds it to the position each step. No engine forces — momentum, Δt and drag do not apply.' },
            { value: 'force', label: 'Force', title: 'Forces accumulate into velocity: Apply Force plus the engine’s own (collision, attraction, springs, charge), integrated with momentum, Δt and drag.' },
          ]}
        />
        <Hint>
          {motion.value === 'static'
            ? 'Nothing moves on its own — the rule places agents with Set Agent Position.'
            : motion.value === 'velocity'
              ? 'The graph-set velocity is added to the position each step; no engine forces.'
              : 'Apply Force + the engine forces integrate into velocity (see the Motion section below).'}
        </Hint>
        {origin('motion', motion, v => MOTION_TEXT[v])}
      </div>

      <div className={styles.fieldGroup}>
        <SubLabel>Physics</SubLabel>
        <div>
          <FieldRow label="Collision" title="What happens when agents overlap. Soft-sphere: a force pushes them apart. Positional: they are moved apart at the end of the step, so they never overlap.">
            <select className={styles.selectInput} style={selStyle} value={collision} onChange={e => choose({ collision: e.target.value === 'soft' || e.target.value === 'positional' ? e.target.value : undefined })}>
              <option value="off">Off</option>
              <option value="soft">Soft-sphere (force)</option>
              <option value="positional">Positional (hard)</option>
            </select>
          </FieldRow>
          {softOn && (
            <SubBlock>
              <FieldRow label="Repulsion μ" title="Volume-exclusion stiffness of the soft-sphere force.">{NF('repulsionStiffness', { min: 0, step: 0.1 })}</FieldRow>
              {rangeRow}
            </SubBlock>
          )}
          {collision === 'positional' && (
            <SubBlock>
              <FieldRow label="Positional iterations" title="Jacobi projection sweeps per step — more = tighter no-overlap packing.">
                {NF('positionalIterations', { min: 1, max: 16, integer: true, step: 1 })}
              </FieldRow>
            </SubBlock>
          )}
          {/* A force, so it switches Motion to Force, unless that is fixed. */}
          <div style={{ marginTop: 'var(--space-3)' }}>
            <CheckRow
              checked={attractionOn}
              onChange={on => choose({ attraction: on })}
              label="Attraction"
              disabled={!attractionOn && !!choices.motion && !forceMode}
              title={choices.motion && !forceMode
                ? 'Attraction is a force, and Motion was set by hand to something without forces. Set Motion to Force to use it.'
                : 'Agents that touch stick together: a short-range force between contact and Interaction range × contact. Agents with a bond are not affected.'}
            />
            {attractionOn && forceMode && (
              <SubBlock>
                <FieldRow label="Attraction μ" title="How strongly agents that touch stick together.">{NF('adhesionStiffness', { min: 0, step: 0.1 })}</FieldRow>
                {!softOn && rangeRow}
              </SubBlock>
            )}
          </div>
        </div>
        <div>
          <FieldRow label="Bonds" title="Lasting connections between two agents. Data: only an edge that the rules can use. Physics: the edge is also a spring.">
            <select className={styles.selectInput} style={selStyle} value={bonds.value} onChange={e => chooseBonds(e.target.value === 'physics' ? 'physics' : e.target.value === 'data' ? 'data' : 'off')}>
              <option value="off">Off</option>
              <option value="data">Data (edges)</option>
              <option value="physics">Physics (springs)</option>
            </select>
          </FieldRow>
          {origin('bonds', bonds, v => (v === 'off' ? 'no bonds' : 'bonds'))}
          {bonds.value === 'data' && <Hint>Edges only — no spring force. Form / Break Bond, For Each Bond and the bond attributes all work.</Hint>}
          {bonds.value === 'physics' && (
            <SubBlock>
              <FieldRow label="Bond stiffness λ" title="Spring stiffness — the spring force is λ(l − L).">{NF('bondStiffness', { min: 0, step: 0.1 })}</FieldRow>
              <FieldRow label="Bond rest length" title="Spring rest length L for new bonds.">{NF('bondRestLength', { min: 0, step: 0.1 })}</FieldRow>
              <CheckRow
                checked={!!cb?.autoBond}
                onChange={on => updateCenterBased({ autoBond: on })}
                label="Auto-bond by distance"
                title="The engine bonds agents within the form distance and breaks bonds past the break distance (hysteresis) — the simplest path to a glued cluster, no Form Bond node needed."
              />
              {!!cb?.autoBond && (
                <SubBlock>
                  <FieldRow label="Form distance" title="× contact distance — auto-bond within this.">{NF('formDistance', { min: 1, step: 0.05 })}</FieldRow>
                  <FieldRow label="Break distance" title="× contact distance — auto-bond breaks past this (> form: hysteresis).">{NF('breakDistance', { min: 1, step: 0.05 })}</FieldRow>
                </SubBlock>
              )}
            </SubBlock>
          )}
        </div>
        <div>
          <CheckRow checked={chargeOn} onChange={on => choose({ charge: on })} label="Charge" title="A long-range force between all agents, for example to spread out a graph." />
          {chargeOn && (
            <SubBlock>
              {/* C10 / P11a — WHICH charge law runs. Cutoff is the L1 pair
                  force truncated at `chargeMaxDist`; Global drops the cutoff
                  and sums EVERY pair through a deterministic Barnes–Hut
                  octree. A different LAW, not a speed-up — the trajectory
                  differs, and the file records the choice. */}
              <FieldRow label="Charge range" title="How far the charge reaches. Cutoff = a finite-range pair force evaluated in the neighbor stencil. Global = every pair interacts, summed with a Barnes–Hut tree (still fully deterministic on the CPU engines).">
                <select className={styles.selectInput} style={selStyle} value={range} onChange={e => updateCenterBased({ chargeRange: e.target.value === 'global' ? 'global' : 'cutoff' })}>
                  <option value="cutoff">Cutoff (hash)</option>
                  <option value="global">Global (Barnes–Hut)</option>
                </select>
              </FieldRow>
              <FieldRow label="Charge strength" title="k in f = k·(1/(1+d²) − 1/(1+cutoff²))·(pⱼ − pᵢ). NEGATIVE = repulsive (the layout-opening case).">
                <NumberField className={`${styles.numberInput} ${styles.numSmall}`} value={chargeStrengthOf(cb)} onNumber={n => updateCenterBased({ chargeStrength: n })} step={0.5} />
              </FieldRow>
              {range === 'cutoff' ? (
                <>
                  <FieldRow label="Charge cutoff" title={`Cutoff distance in world units; also widens the spatial-hash bin edge so the neighbor stencil covers it. Defaults to ${CHARGE_MAX_DIST_REST_MULTIPLE}× the bond rest length (${(CHARGE_MAX_DIST_REST_MULTIPLE * num('bondRestLength')).toFixed(1)}) — clear the field to restore it. A much larger cutoff inflates the layout and costs more per step (in 3D the stencil is a VOLUME, so keep it tight); if a growing graph outruns it, Global is the answer, not a bigger number.`}>
                    <NumberField className={`${styles.numberInput} ${styles.numSmall}`} value={chargeMaxDistOf(cb)} onNumber={n => updateCenterBased({ chargeMaxDist: n })} onClear={() => updateCenterBased({ chargeMaxDist: undefined })} min={0} step={1} />
                  </FieldRow>
                  <Hint>Finite reach. A graph that outgrows the cutoff needs Global, not a bigger number.</Hint>
                </>
              ) : (
                <>
                  <FieldRow label="Accuracy θ" title="Barnes–Hut opening angle. A group of agents is collapsed to one center-of-mass body when extent² < θ²·d². Smaller = more exact and slower. Approximate is not random — the CPU engines stay bit-reproducible, so a fixed seed replays exactly; θ is part of the force law your file records.">
                    <NumberField className={`${styles.numberInput} ${styles.numSmall}`} value={chargeThetaOf(cb)} onNumber={n => updateCenterBased({ chargeTheta: n })} onClear={() => updateCenterBased({ chargeTheta: undefined })} min={MIN_CHARGE_THETA} max={MAX_CHARGE_THETA} step={0.1} />
                  </FieldRow>
                  <Hint>Every pair interacts (distant groups by center of mass). GPU residency is off while Global is on — the tree is rebuilt on the CPU each generation.</Hint>
                </>
              )}
            </SubBlock>
          )}
        </div>
        <div>
          <CheckRow checked={growth.value} onChange={on => choose({ growth: on === growth.automatic ? undefined : on })} label="Growth" title="The radius of an agent grows a bit in each step until it is the target radius." />
          {growth.value && (
            <SubBlock>
              <FieldRow label="Growth rate" title="Radius units per step toward the target radius (Set Target Radius).">{NF('growthRate', { min: 0, step: 0.01 })}</FieldRow>
            </SubBlock>
          )}
          {(growth.value || growth.byHand) && origin('growth', growth, v => (v ? 'growth' : 'no growth'))}
        </div>
        <AgentSearchRow model={model} />
      </div>
    </div>
  );
}

const MOTION_TEXT: Record<MotionMode, string> = { force: 'Force', velocity: 'Velocity', static: 'Static' };
const PHYSICS_TEXT = { collision: 'Collision', attraction: 'Attraction', charge: 'Charge', springs: 'springs' };

/** "Form Bond, Break Bond and 2 more". */
function reasonsText(reasons: readonly AgentReason[]): string {
  const names = [...new Set(reasons.map(r => ('physics' in r ? PHYSICS_TEXT[r.physics] : getNodeDef(r.node)?.label ?? r.node)))];
  if (names.length > 3) return `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`;
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0] ?? '';
}

/** Only what is chosen: automatic and off are not there. */
function without(choices: AgentChoices): AgentChoices {
  const { collision, charge, attraction, springs, motion, bonds, growth } = choices;
  return {
    ...(collision ? { collision } : {}), ...(charge ? { charge } : {}), ...(attraction ? { attraction } : {}), ...(springs ? { springs } : {}),
    ...(motion ? { motion } : {}), ...(bonds === undefined ? {} : { bonds }), ...(growth === undefined ? {} : { growth }),
  };
}
