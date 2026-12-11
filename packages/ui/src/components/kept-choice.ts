import { createContext, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref, type RefObject } from 'react';

/** Roots that have already compared their controls with what was rendered (see useKeptChoice). */
const taken = new WeakSet<Element>();

/**
 * Keeps a choice a person made in a server-rendered checkbox, radio group, switch or select before
 * the page hydrated: once hydrated, the control shows that choice, the form posts it, and the code
 * that holds the value (or shows something from it) hears of it through `onChange`.
 *
 * React Aria holds a choice control's state itself, starting from the server's value, and renders
 * the native input from that state (a controlled native select works the same way), while the
 * browser's own state is what a person changes before the scripts run. So the wrapper reads its
 * control once, as it mounts: a state that differs from what React rendered was chosen (or restored
 * by the browser) before hydration, and becomes the control's state. This runs in a layout effect,
 * so the render that takes it in happens before the browser paints. A control that mounts on the
 * client already shows what React rendered, so nothing changes there, and with nothing chosen no
 * `onChange` fires and nothing renders again.
 *
 * `read` gives what the control under `root` shows, or undefined to leave it as rendered; `same`
 * compares two values. Returns a pair: the `value` to pass on with the `onChange` that keeps it, and
 * apart from them (so rendering reads no ref) a ref for the root element, which the caller's ref
 * also receives (before the caller's own layout effects run). The value is undefined while there is no default and nothing has been adopted: a radio group
 * then stays uncontrolled, also through later clicks, since React Aria's own "nothing" is null,
 * which Mux's props do not take.
 */
export function useKeptChoice<T, E extends Element>(
  { value, defaultValue, onChange }: { value: T | undefined; defaultValue: T | undefined; onChange: ((next: T) => void) | undefined },
  read: (root: E) => T | undefined,
  same: (a: T, b: T) => boolean,
  callerRef: Ref<E> | undefined,
): [{ value: T | undefined; onChange: (next: T) => void }, RefObject<E | null>] {
  const [own, setOwn] = useState(defaultValue);
  const controlled = value !== undefined;
  const shown = controlled ? value : own;
  const change = (next: T) => {
    if (!controlled && own !== undefined) setOwn(next);
    onChange?.(next);
  };
  const adopt = (next: T) => {
    if (!controlled) setOwn(next);
    onChange?.(next);
  };
  const root = useRef<E | null>(null);
  // What the first commit rendered and how to take in what the control shows, for the mount-only check below.
  const first = useRef({ shown, adopt, read, same });
  useLayoutEffect(() => {
    const element = root.current;
    // Once per element, so a second run of the check (Strict Mode) does nothing.
    if (!element || taken.has(element)) return;
    taken.add(element);
    const { shown, adopt, read, same } = first.current;
    const showing = read(element);
    if (showing !== undefined && (shown === undefined || !same(showing, shown))) adopt(showing);
  }, []);
  useImperativeHandle<E | null, E | null>(callerRef, () => root.current, []);
  return [{ value: shown, onChange: change }, root];
}

/** The first checkbox under `root` (a switch is one too): whether it is ticked. */
export const readChecked = (root: Element): boolean | undefined => root.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked;

/** The radio ticked under `root`, or undefined when none is (a radio cannot be unticked by hand). */
export const readRadio = (root: Element): string | undefined => root.querySelector<HTMLInputElement>('input[type="radio"]:checked')?.value;

/** The values of the checkboxes ticked under `root`, in page order. */
export const readTicked = (root: Element): string[] =>
  Array.from(root.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'), (box) => (box.checked ? [box.value] : [])).flat();

/** Two lists of values hold the same values, in any order. */
export const sameSet = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((value) => b.includes(value));

/**
 * True inside a CheckboxGroup, whose state holds its checkboxes' choices: a checkbox there leaves
 * the keeping to the group (checkbox-group.tsx, mux-checkbox.tsx).
 */
export const InCheckboxGroup = createContext(false);
