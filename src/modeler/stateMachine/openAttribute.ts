import { useContext } from 'react';
import { ModelerDetailContext } from '../ModelerDetailContext';
import { openModelerPanel } from '../panels/propertiesWidgets';

/** Show the editor of an attribute in the left panels, from anywhere in the modeler. */
export function useOpenAttribute(): (id: string) => void {
  const detail = useContext(ModelerDetailContext);
  return id => {
    openModelerPanel('attributes');
    detail?.setSelected('attributes', `attr:${id}`);
  };
}
