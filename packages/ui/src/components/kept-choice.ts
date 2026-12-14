import { createContext, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref, type RefObject } from 'react';
import { useHydrated } from '../composer/use-hydrated.ts';

/** Roots that have already compared their controls with what was rendered (see useKeptChoice). */
const taken = new WeakSet<Element>();

/** How useKeptChoice reads one kind of choice control under its root, and puts back what React rendered. */
export interface ChoiceKind<T> {
  /** What the control under `root` shows, or undefined to leave it as rendered. */
  read: (root: Element) => T | undefined;
  /** Makes the control under `root` show `value` again (undefined: nothing chosen). */
  show: (root: Element, value: T | undefined) => void;
  same: (a: T, b: T) => boolean;
}

/**
 * Keeps a choice a person made in a server-rendered checkbox, radio group, switch or select before
 * the page hydrated: once hydrated, the control shows that choice, the form posts it, and the code
 * that holds the value (or shows something from it) hears of it through `onChange`.
 *
 * React Aria holds a choice control's state itself, starting from the server's value, and renders
 * the native input from that state (a controlled native select works the same way), while the
 * browser's own state is what a person changes before the scripts run. So the wrapper reads its
 * control once, on the mount that hydrates the server's markup: a state that differs from what
 * React rendered was chosen (or restored by the browser) before hydration, and becomes the
 * control's state. This runs in a layout effect, so the render that takes it in happens before the
 * browser paints. A control that mounts later on the client adopts nothing (its markup is React's
 * own), and with nothing chosen no `onChange` fires. One exception: a select whose value matches
 * none of its options shows its first option before hydration, which it then adopts.
 *
 * A control that is disabled or read-only (`locked`) as it hydrates adopts nothing and calls
 * nothing, as the control itself would refuse the change: a native checkbox ignores `readonly`, so
 * what the browser shows there is put back to what was rendered.
 *
 * `kind` reads, shows and compares the control's values. Returns a pair: the `value` to pass on
 * with the `onChange` that keeps it, and apart from them (so rendering reads no ref) a ref for the
 * root element, which the caller's ref also receives (before the caller's own layout effects run).
 * The value is undefined only while there is no default and nothing has been chosen. A `value` or `defaultValue`
 * of null (a radio group's, as React Aria's) is a choice of nothing: controlled with nothing chosen, or starting so.
 */
export function useKeptChoice<T, E extends Element, V extends T | null = T>(
  {
    value,
    defaultValue,
    onChange,
    locked = false,
  }: { value: V | undefined; defaultValue: V | undefined; onChange: ((next: T) => void) | undefined; locked?: boolean | undefined },
  kind: ChoiceKind<T>,
  callerRef: Ref<E> | undefined,
): [{ value: T | V | undefined; onChange: (next: T) => void }, RefObject<E | null>] {
  const [own, setOwn] = useState<T | V | undefined>(defaultValue);
  const controlled = value !== undefined;
  const shown = controlled ? value : own;
  const change = (next: T) => {
    if (!controlled) setOwn(next);
    onChange?.(next);
  };
  const root = useRef<E | null>(null);
  // False on the render that hydrates the server's markup, true on a later mount on the client.
  const client = useHydrated();
  // What the first commit rendered and how to take in what the control shows, for the mount-only check below.
  const first = useRef({ client, shown, locked, change, kind });
  useLayoutEffect(() => {
    const element = root.current;
    const { client, shown, locked, change, kind } = first.current;
    // Once per element, so a second run of the check (Strict Mode) does nothing.
    if (!element || client || taken.has(element)) return;
    taken.add(element);
    const showing = kind.read(element);
    if (showing === undefined || (shown != null && kind.same(showing, shown))) return;
    if (locked) kind.show(element, shown ?? undefined);
    else change(showing);
  }, []);
  useImperativeHandle<E | null, E | null>(callerRef, () => root.current, []);
  return [{ value: shown, onChange: change }, root];
}

const firstBox = (root: Element) => root.querySelector<HTMLInputElement>('input[type="checkbox"]');
const radios = (root: Element) => root.querySelectorAll<HTMLInputElement>('input[type="radio"]');
const boxes = (root: Element) => root.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
const select = (root: Element) => root.closest('select') ?? root.querySelector('select');

/** Two lists of values hold the same values, in any order. */
export const sameSet = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((value) => b.includes(value));

/** A checkbox or a switch (one too): whether its box is ticked. */
export const checkedChoice: ChoiceKind<boolean> = {
  read: (root) => firstBox(root)?.checked,
  show: (root, value) => {
    const box = firstBox(root);
    if (box) box.checked = value === true;
  },
  same: Object.is,
};

/**
 * A radio group over values of type `T`: the value of the radio ticked, or undefined when none is (a radio
 * cannot be unticked by hand). The group renders its radios from its own values, so the one ticked is a `T`.
 */
export const radioChoice = <T extends string>(): ChoiceKind<T> => ({
  read: (root) => root.querySelector<HTMLInputElement>('input[type="radio"]:checked')?.value as T | undefined,
  show: (root, value) => {
    for (const radio of radios(root)) radio.checked = radio.value === value;
  },
  same: Object.is,
});

/** A checkbox group: the values of the boxes ticked, in page order. */
export const tickedChoice: ChoiceKind<string[]> = {
  read: (root) => Array.from(boxes(root), (box) => (box.checked ? [box.value] : [])).flat(),
  show: (root, value) => {
    for (const box of boxes(root)) box.checked = value?.includes(box.value) ?? false;
  },
  same: sameSet,
};

/** A native select (the root, or one under it): the value of the option chosen. */
export const selectChoice: ChoiceKind<string> = {
  read: (root) => select(root)?.value,
  show: (root, value) => {
    const control = select(root);
    if (control && value !== undefined) control.value = value;
  },
  same: Object.is,
};

/**
 * True inside a CheckboxGroup, whose state holds its checkboxes' choices: a checkbox there leaves
 * the keeping to the group (checkbox-group.tsx, checkbox-field.tsx, mux-checkbox.tsx).
 */
export const InCheckboxGroup = createContext(false);
