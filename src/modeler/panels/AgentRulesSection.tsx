import type { ReactNode } from 'react';
import type { AgentChoices, BondsMode, CAModel, MotionMode } from '../../model/types';
import { CENTER_BASED_DEFAULTS, cbNum } from '../../model/centerBased';
import { countsInRange, otherUses, withoutEffect, type AgentNumber } from '../../model/agentEffects';
import { agentSettings, settingsOf, type AgentSetting } from '../../model/agentSettings';
import type { CenterBasedConfig } from '../../model/types';
import { AgentSearchRow } from './AgentSearchRow';
import { Reasons } from './RuleLink';
import { FieldRow, Hint, LinkButton, Section, showSetting, SubBlock } from './propertiesWidgets';
import styles from './PanelContent.module.css';

/** A row for a number, if the engine reads it now (`numbersInUse`). */
export type NumberRow = (k: AgentNumber, label: string, title: string, limits?: { min?: number; max?: number; step?: number; integer?: boolean }) => ReactNode;

export const MOTION_TEXT: Record<MotionMode, string> = { force: 'Force', velocity: 'Velocity', static: 'Static' };

/**
 * WHAT THE RULES USE, and because of which node: how agents move, how far they look, bonds,
 * growth and the rest. Motion and Bonds can be fixed by hand. What does nothing because of
 * that is named below the row, with links.
 */
export function AgentRulesSection({ model, choose, row }: {
  model: CAModel;
  choose: (changes: AgentChoices, more?: Partial<CenterBasedConfig>) => void;
  row: NumberRow;
}) {
  const { motion, bonds, growth } = agentSettings(model), lost = withoutEffect(model), cfg = settingsOf(model);
  const uses = otherUses(model), unused = uses.filter(u => u.reasons.length === 0).map(u => u.name.toLowerCase());
  const growthShown = growth.value || growth.byHand;
  if (!growthShown) unused.unshift('growth');
  const nothing = motion.reasons.length + bonds.reasons.length + growth.reasons.length === 0 && unused.length === uses.length + 1;

  /** Where the value comes from. */
  const origin = <T extends string | boolean>(name: 'motion' | 'bonds' | 'growth', s: AgentSetting<T>, text: (value: T) => string, none: string) => {
    const reasons = <Reasons model={model} reasons={s.reasons} />, some = s.reasons.length > 0;
    const why = some && lost[name].length === 0 && <><br />Automatic because of {reasons}</>; // or they are named below
    if (!s.byHand) return <Hint>{some ? <>Because of {reasons}</> : none}</Hint>;
    const automatic = <LinkButton onClick={() => choose({ [name]: undefined })} title="Follow the rules again">Use automatic</LinkButton>;
    return s.value === s.automatic
      ? <Hint>Set by hand, the same as automatic now. It stays if the rules change. {automatic}{why}</Hint>
      : <Hint>Set by hand. Automatic would be {text(s.automatic)}. {automatic}{why}</Hint>;
  };
  const bondText = (v: BondsMode) => (v === 'off' ? 'None' : 'On');

  return (
    <Section id="agents.rules" title="What your rules use">
      <div className={styles.fieldGroup}>
        <div data-setting="motion">
          <FieldRow label="Motion" title={'How agents move.\n\n• Static: only Set Agent Position moves them.\n• Velocity: they keep the velocity that a rule sets.\n• Force: what pushes and pulls them adds up.\n\nAutomatic follows your rules and the physics below. Another value stays as it is, also when the rules change.'}>
            <select
              className={`${styles.selectInput} ${styles.selectSmall}`} aria-label="Motion" value={motion.byHand ? motion.value : ''}
              onChange={e => choose({ motion: (e.target.value || undefined) as MotionMode | undefined })}
            >
              <option value="">Automatic ({MOTION_TEXT[motion.automatic]})</option>
              {(['static', 'velocity', 'force'] as const).map(m => <option key={m} value={m}>{MOTION_TEXT[m]}</option>)}
            </select>
          </FieldRow>
          {origin('motion', motion, v => MOTION_TEXT[v], 'No rule moves the agents yet.')}
          {lost.motion.length > 0 && <Hint warn>⚠ Without effect because of this: <Reasons model={model} reasons={lost.motion} /></Hint>}
          {lost.momentum.length > 0 && (
            <Hint warn>⚠ <LinkButton onClick={() => showSetting('agents.motion', 'momentum')} title="Show it below">Momentum ›</LinkButton> is 0, which stops the agents in each step. Without effect because of that: <Reasons model={model} reasons={lost.momentum} /></Hint>
          )}
        </div>

        <div>
          <AgentSearchRow model={model} />
          {!cfg?.useBondingPhysics && countsInRange(model) && row('interactionRange', 'Interaction range', 'Neighbor Density without a radius counts the agents within this many times the distance at which two agents touch.', { min: 1, step: 0.1 })}
        </div>

        <div data-setting="bonds">
          <FieldRow label="Bonds" title={'Lasting connections between two agents.\n\nAutomatic: there are bonds when a rule makes, reads or needs them, or with Springs. On is for bonds that only the Glue brush makes.'}>
            <select
              className={`${styles.selectInput} ${styles.selectSmall}`} aria-label="Bonds" value={bonds.byHand ? bondText(bonds.value) : ''}
              onChange={e => choose({ bonds: e.target.value === '' ? undefined : e.target.value === 'On' },
                e.target.value === 'On' && cbNum(model.centerBased, 'maxBonds') < 1 ? { maxBonds: CENTER_BASED_DEFAULTS.maxBonds } : {})}
            >
              <option value="">Automatic ({bondText(bonds.automatic)})</option>
              <option value="None">None</option>
              <option value="On">On</option>
            </select>
          </FieldRow>
          {origin('bonds', bonds, bondText, 'No rule needs bonds yet.')}
          {lost.bonds.length > 0 && <Hint warn>⚠ Without effect because of this: <Reasons model={model} reasons={lost.bonds} /></Hint>}
          {bonds.value !== 'off' && cbNum(cfg, 'maxBonds') < 1 && (
            <Hint warn>⚠ There is room for none: set <LinkButton onClick={() => showSetting('agents.limits', 'maxBonds')} title="Show it below">Max bonds / agent ›</LinkButton> to 1 or more.</Hint>
          )}
          {bonds.value === 'data' && row('bondStiffness', 'Bond stiffness', 'How much a stretched bond counts when Divide Agent looks for its direction. The bonds pull nothing, as Springs are off.', { min: 0, step: 0.1 })}
        </div>

        {growthShown && (
          <div data-setting="growth">
            <FieldRow label="Growth" title="The radius of an agent grows a bit in each step until it is the target radius.">
              <span className={styles.readOut}>{growth.value ? 'On' : 'Off'}</span>
            </FieldRow>
            {origin('growth', growth, v => (v ? 'On' : 'Off'), '')}
            {lost.growth.length > 0 && <Hint warn>⚠ Agents keep their size. Growth is needed by <Reasons model={model} reasons={lost.growth} /></Hint>}
            <SubBlock>{row('growthRate', 'Growth rate', 'How much the radius changes in each step, until it is the target radius.', { min: 0, step: 0.01 })}</SubBlock>
          </div>
        )}

        {uses.filter(u => u.reasons.length > 0).map(u => (
          <FieldRow key={u.name} label={u.name}>
            <span className={styles.readOut}>used by <Reasons model={model} reasons={u.reasons} /></span>
          </FieldRow>
        ))}
        <Hint>
          {nothing
            ? 'Your rules use nothing else yet. Add a node such as Apply Force, Get Nearby Agents or Form Bond to an event, and it appears here.'
            : unused.length > 0 && `Not used: ${unused.join(', ')}.`}
        </Hint>
      </div>
    </Section>
  );
}
