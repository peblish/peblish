import { Switch as MuxSwitch, type SwitchProps } from '@muxui/react';
import type { Ref } from 'react';
import { checkedChoice, useKeptChoice } from './kept-choice.ts';

export type { SwitchProps } from '@muxui/react';

/** Mux UI's Switch, keeping it turned on or off before the page hydrated (kept-choice.ts). */
export function Switch({ ref, selected, defaultSelected, onChange, ...props }: SwitchProps & { ref?: Ref<HTMLDivElement> }) {
  const [kept, root] = useKeptChoice(
    { value: selected, defaultValue: defaultSelected ?? false, onChange, locked: props.disabled || props.readOnly },
    checkedChoice,
    ref,
  );
  return <MuxSwitch {...props} ref={root} selected={kept.value} onChange={kept.onChange} />;
}
