import { SwitchField as MuxSwitchField, type SwitchFieldRootProps } from '@muxui/react';
import type { Ref } from 'react';
import { checkedChoice, useKeptChoice } from './kept-choice.ts';

export type {
  SwitchFieldRootProps,
  SwitchFieldButtonProps,
  SwitchFieldThumbProps,
  SwitchFieldDescriptionProps,
  SwitchFieldErrorProps,
} from '@muxui/react';

/** Mux UI's SwitchField.Root, keeping it turned on or off before the page hydrated (kept-choice.ts). */
function Root({ ref, checked, defaultChecked, onChange, ...props }: SwitchFieldRootProps & { ref?: Ref<HTMLDivElement> }) {
  const [kept, root] = useKeptChoice(
    { value: checked, defaultValue: defaultChecked ?? false, onChange, locked: props.disabled || props.readOnly },
    checkedChoice,
    ref,
  );
  return <MuxSwitchField.Root {...props} ref={root} checked={kept.value} onChange={kept.onChange} />;
}

/** Mux UI's SwitchField parts, with the root above. */
export const SwitchField = Object.freeze({ ...MuxSwitchField, Root });
