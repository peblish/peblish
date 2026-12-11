import {
  Checkbox as MuxCheckbox,
  CheckboxField as MuxCheckboxField,
  CheckboxGroup as MuxCheckboxGroup,
  RadioField,
  RadioGroup as MuxRadioGroup,
  SelectNative,
  Switch as MuxSwitch,
} from '@muxui/react';
import type { ReactElement } from 'react';
import { renderToString } from 'react-dom/server';
import { expect, test } from 'vitest';
import { CheckboxField } from './checkbox-field.tsx';
import { CheckboxGroup } from './checkbox-group.tsx';
import { sameSet } from './kept-choice.ts';
import { Checkbox } from './mux-checkbox.tsx';
import { RadioGroup } from './radio-group.tsx';
import { Select } from './select.tsx';
import { Switch } from './switch.tsx';

// The wrappers that keep an early choice (kept-choice.ts) render on the server exactly what Mux UI
// renders for the same props, so hydration finds the markup it expects. What they do as the page
// hydrates is covered in a browser by e2e/ui-pieces/kept-choices.spec.ts (no DOM runs here).

const same = (ours: ReactElement, mux: ReactElement) => expect(renderToString(ours)).toBe(renderToString(mux));

test('a checkbox field renders as Mux renders it, ticked or not, controlled or not', () => {
  for (const props of [{}, { defaultChecked: true }, { checked: true }, { checked: false }]) {
    same(
      <CheckboxField.Root name="a" value="yes" {...props}>
        <CheckboxField.Button>A</CheckboxField.Button>
      </CheckboxField.Root>,
      <MuxCheckboxField.Root name="a" value="yes" {...props}>
        <MuxCheckboxField.Button>A</MuxCheckboxField.Button>
      </MuxCheckboxField.Root>,
    );
  }
});

test('a checkbox on its own and a group of them render as Mux renders them', () => {
  same(
    <Checkbox name="b" defaultChecked>
      B
    </Checkbox>,
    <MuxCheckbox name="b" defaultChecked>
      B
    </MuxCheckbox>,
  );
  same(
    <CheckboxGroup label="Set" name="set" defaultValue={['y']}>
      <Checkbox value="x">X</Checkbox>
      <Checkbox value="y">Y</Checkbox>
    </CheckboxGroup>,
    <MuxCheckboxGroup label="Set" name="set" defaultValue={['y']}>
      <MuxCheckbox value="x">X</MuxCheckbox>
      <MuxCheckbox value="y">Y</MuxCheckbox>
    </MuxCheckboxGroup>,
  );
});

test('a radio group renders as Mux renders it, with a choice or none', () => {
  for (const props of [{}, { defaultValue: 'two' }, { value: 'one' }]) {
    same(
      <RadioGroup label="Pick" name="pick" {...props}>
        <RadioField.Root value="one">
          <RadioField.Button>One</RadioField.Button>
        </RadioField.Root>
        <RadioField.Root value="two">
          <RadioField.Button>Two</RadioField.Button>
        </RadioField.Root>
      </RadioGroup>,
      <MuxRadioGroup label="Pick" name="pick" {...props}>
        <RadioField.Root value="one">
          <RadioField.Button>One</RadioField.Button>
        </RadioField.Root>
        <RadioField.Root value="two">
          <RadioField.Button>Two</RadioField.Button>
        </RadioField.Root>
      </MuxRadioGroup>,
    );
  }
});

test('a switch renders as Mux renders it', () => {
  same(<Switch label="Flip" name="flip" value="on" defaultSelected />, <MuxSwitch label="Flip" name="flip" value="on" defaultSelected />);
});

test('a select marks the option the browser would show anyway', () => {
  const selected = (html: string) =>
    [...html.matchAll(/<option[^>]*selected=""[^>]*value="([^"]*)"|<option[^>]*value="([^"]*)"[^>]*selected=""/g)].map((m) => m[1] ?? m[2]);
  expect(selected(renderToString(<Select label="Size" name="size" items={['s', 'm']} defaultValue="m" />))).toEqual(['m']);
  expect(selected(renderToString(<Select label="Size" name="size" items={['s', 'm']} value="s" />))).toEqual(['s']);
  // Nothing given: the first option that can be chosen, or the empty placeholder.
  const items = [{ id: 'x', label: 'X', disabled: true }, 'y'];
  expect(selected(renderToString(<Select label="Size" name="size" items={items} />))).toEqual(['y']);
  expect(selected(renderToString(<Select label="Size" name="size" items={items} placeholder="" />))).toEqual(['']);
  // The rest of the markup is Mux's native select.
  expect(renderToString(<Select label="Size" name="size" items={['s']} />)).toContain(
    renderToString(
      <SelectNative label="Size" name="size">
        <option value="s">s</option>
      </SelectNative>,
    ).slice(0, 40),
  );
});

test('two lists hold the same values in any order', () => {
  expect(sameSet(['a', 'b'], ['b', 'a'])).toBe(true);
  expect(sameSet(['a'], ['a', 'b'])).toBe(false);
  expect(sameSet([], [])).toBe(true);
});
