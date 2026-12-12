import { RadioGroup as MuxRadioGroup, type RadioGroupProps } from '@muxui/react';
import type { Ref } from 'react';
import { radioChoice, useKeptChoice } from './kept-choice.ts';

export type { RadioGroupProps, RadioOption } from '@muxui/react';

/**
 * React Aria's "no radio chosen" for a group it does not hold itself. Mux UI hands `value` on to
 * React Aria unchanged but types it as a string only, so the null is typed as one here.
 */
const nothing = null as unknown as string;

/**
 * Mux UI's RadioGroup, keeping a radio chosen before the page hydrated (kept-choice.ts); its
 * RadioFields read the group's state. Always controlled, also before anything is chosen (with
 * `nothing`), so a group with no default never changes from uncontrolled to controlled.
 */
export function RadioGroup({ ref, value, defaultValue, onChange, ...props }: RadioGroupProps & { ref?: Ref<HTMLDivElement> }) {
  const [kept, root] = useKeptChoice({ value, defaultValue, onChange, locked: props.disabled || props.readOnly }, radioChoice, ref);
  return <MuxRadioGroup {...props} ref={root} value={kept.value ?? nothing} onChange={kept.onChange} />;
}
