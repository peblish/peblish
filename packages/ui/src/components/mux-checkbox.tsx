import { Checkbox as MuxCheckbox, type CheckboxProps } from '@muxui/react';
import { useContext, type Ref } from 'react';
import { checkedChoice, InCheckboxGroup, useKeptChoice } from './kept-choice.ts';

export type { CheckboxProps } from '@muxui/react';

type Props = CheckboxProps & { ref?: Ref<HTMLLabelElement> };

/** A checkbox on its own, keeping a box ticked or cleared before the page hydrated (kept-choice.ts). */
function KeptCheckbox({ ref, checked, defaultChecked, onChange, ...props }: Props) {
  const [kept, root] = useKeptChoice(
    { value: checked, defaultValue: defaultChecked ?? false, onChange, locked: props.disabled },
    checkedChoice,
    ref,
  );
  return <MuxCheckbox {...props} ref={root} checked={kept.value} onChange={kept.onChange} />;
}

/** Mux UI's Checkbox. In a CheckboxGroup the group holds the choice and keeps it (checkbox-group.tsx). */
export function Checkbox(props: Props) {
  return useContext(InCheckboxGroup) ? <MuxCheckbox {...props} /> : <KeptCheckbox {...props} />;
}
