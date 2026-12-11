import { CheckboxField as MuxCheckboxField, type CheckboxFieldRootProps } from '@muxui/react';
import type { Ref } from 'react';
import { readChecked, useKeptChoice } from './kept-choice.ts';

export type {
  CheckboxFieldRootProps,
  CheckboxFieldButtonProps,
  CheckboxFieldIndicatorProps,
  CheckboxFieldDescriptionProps,
  CheckboxFieldErrorProps,
} from '@muxui/react';

/** Mux UI's CheckboxField.Root, keeping a box ticked or cleared before the page hydrated (kept-choice.ts). */
function Root({ ref, checked, defaultChecked, onChange, ...props }: CheckboxFieldRootProps & { ref?: Ref<HTMLDivElement> }) {
  const [kept, root] = useKeptChoice({ value: checked, defaultValue: defaultChecked ?? false, onChange }, readChecked, Object.is, ref);
  return <MuxCheckboxField.Root {...props} ref={root} checked={kept.value} onChange={kept.onChange} />;
}

/** Mux UI's CheckboxField parts, with the root above. */
export const CheckboxField = Object.freeze({ ...MuxCheckboxField, Root });
