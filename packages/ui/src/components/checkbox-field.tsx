import { CheckboxField as MuxCheckboxField, type CheckboxFieldRootProps } from '@muxui/react';
import { useContext, type Ref } from 'react';
import { checkedChoice, InCheckboxGroup, useKeptChoice } from './kept-choice.ts';

export type {
  CheckboxFieldRootProps,
  CheckboxFieldButtonProps,
  CheckboxFieldIndicatorProps,
  CheckboxFieldDescriptionProps,
  CheckboxFieldErrorProps,
} from '@muxui/react';

type Props = CheckboxFieldRootProps & { ref?: Ref<HTMLDivElement> };

/** A checkbox field on its own, keeping a box ticked or cleared before the page hydrated (kept-choice.ts). */
function KeptRoot({ ref, checked, defaultChecked, onChange, ...props }: Props) {
  const [kept, root] = useKeptChoice(
    { value: checked, defaultValue: defaultChecked ?? false, onChange, locked: props.disabled || props.readOnly },
    checkedChoice,
    ref,
  );
  return <MuxCheckboxField.Root {...props} ref={root} checked={kept.value} onChange={kept.onChange} />;
}

/** Mux UI's CheckboxField.Root. In a CheckboxGroup the group holds the choice and keeps it (checkbox-group.tsx). */
function Root(props: Props) {
  return useContext(InCheckboxGroup) ? <MuxCheckboxField.Root {...props} /> : <KeptRoot {...props} />;
}

/** Mux UI's CheckboxField parts, with the root above. */
export const CheckboxField = Object.freeze({ ...MuxCheckboxField, Root });
