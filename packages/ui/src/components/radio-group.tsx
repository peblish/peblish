import { RadioGroup as MuxRadioGroup, type RadioGroupProps } from '@muxui/react';
import type { Ref } from 'react';
import { readRadio, useKeptChoice } from './kept-choice.ts';

export type { RadioGroupProps, RadioOption } from '@muxui/react';

/** Mux UI's RadioGroup, keeping a radio chosen before the page hydrated (kept-choice.ts); its RadioFields read the group's state. */
export function RadioGroup({ ref, value, defaultValue, onChange, ...props }: RadioGroupProps & { ref?: Ref<HTMLDivElement> }) {
  const [kept, root] = useKeptChoice({ value, defaultValue, onChange }, readRadio, Object.is, ref);
  return <MuxRadioGroup {...props} ref={root} value={kept.value} onChange={kept.onChange} />;
}
