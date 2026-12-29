import type { CAModel } from '../../model/types';
import { otherUses } from '../../model/agentEffects';
import { agentSettings } from '../../model/agentSettings';
import { AgentSearchRow } from './AgentSearchRow';
import { BondsRow, GrowthRow, MotionRow, Numbers } from './AgentSettingRows';
import { Reasons } from './RuleLink';
import { FieldRow, Hint, Section } from './propertiesWidgets';
import styles from './PanelContent.module.css';

/**
 * WHAT THE RULES USE, and because of which node: how agents move, how far they look, bonds,
 * growth and the rest. Motion and Bonds can be fixed by hand. What does nothing because of
 * that is named below the row, with links.
 */
export function AgentRulesSection({ model }: { model: CAModel }) {
  const { motion, bonds, growth } = agentSettings(model);
  const uses = otherUses(model), unused = uses.filter(u => u.reasons.length === 0).map(u => u.name.toLowerCase());
  if (!growth.value && !growth.byHand) unused.unshift('growth');
  const nothing = motion.reasons.length + bonds.reasons.length + growth.reasons.length === 0 && unused.length === uses.length + 1;

  return (
    <Section id="agents.rules" title="What your rules use">
      <div className={styles.fieldGroup}>
        <MotionRow />
        <div>
          <AgentSearchRow model={model} />
          <Numbers of="agent.count" />
        </div>
        <div>
          <BondsRow />
          <Numbers of="structural.divide" />
        </div>
        <GrowthRow />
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
