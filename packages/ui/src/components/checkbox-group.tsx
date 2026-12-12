import { CheckboxGroup as MuxCheckboxGroup, type CheckboxGroupProps } from '@muxui/react';
import type { Ref } from 'react';
import { InCheckboxGroup, tickedChoice, useKeptChoice } from './kept-choice.ts';

export type { CheckboxGroupProps } from '@muxui/react';

/** Mux UI's CheckboxGroup, keeping boxes ticked or cleared before the page hydrated (kept-choice.ts). */
export function CheckboxGroup({ ref, value, defaultValue, onChange, ...props }: CheckboxGroupProps & { ref?: Ref<HTMLDivElement> }) {
  const [kept, root] = useKeptChoice(
    { value, defaultValue: defaultValue ?? [], onChange, locked: props.disabled || props.readOnly },
    tickedChoice,
    ref,
  );
  return (
    <InCheckboxGroup value>
      <MuxCheckboxGroup {...props} ref={root} value={kept.value} onChange={kept.onChange} />
    </InCheckboxGroup>
  );
}
