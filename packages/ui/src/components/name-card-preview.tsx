import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import type { NameCardControl, NameCards, NameCardTarget } from './name-card.tsx';
import { PreviewTrigger } from './preview-trigger.tsx';

// Mux's PreviewTrigger around a name's link (name-card.tsx loads this once the page has hydrated on a
// device that can hover). Mux's delays: 600ms to open on hover or keyboard focus, 200ms to close, and
// the safe area between the name and the card. Mux also keeps the card open while its menu or a
// moderator's Tooltip is open. Two things are the app's:
//  - React Aria opens a preview on a long press on a touch screen. Here a touch only follows the link,
//    as on a phone, so an opening that follows a touch is refused.
//  - Escape inside the card closes it and puts focus back on the name, which stays closed until focus
//    leaves it (React Aria handles Escape on the name itself, and the menu's own Escape closes the menu).
//    A moderator's Tooltip takes the first Escape, so the card closes on the next.
//  - A card closed by its content (Report, Block) does not reopen while it fades out (openChange).

let lastPointer: string = 'mouse';
/** Whether `element` shows a Tooltip now: React Aria describes a trigger by its Tooltip only while it is open. */
const describedByTooltip = (element: Element) =>
  (element.getAttribute('aria-describedby') ?? '').split(' ').some((id) => document.getElementById(id)?.getAttribute('role') === 'tooltip');
let watching = false;
/** Notes how the reader last pointed (touch, a mouse or pen, or the keyboard), once per page. */
function watchPointer() {
  if (watching) return;
  watching = true;
  const note = (event: PointerEvent) => {
    lastPointer = event.pointerType;
  };
  window.addEventListener('pointerdown', note, true);
  window.addEventListener('pointermove', note, true);
  window.addEventListener('keydown', () => (lastPointer = 'keyboard'), true);
}

export default function NameCardPreview({
  target,
  label,
  cards,
  children,
}: {
  target: NameCardTarget;
  label: string;
  cards: NameCards;
  children: ReactElement;
}) {
  const [open, setOpen] = useState(false);
  const card = useRef<HTMLDivElement>(null);
  /** Focus was put back on the name by Escape: a keyboard opening waits until focus has left it. */
  const quiet = useRef(false);
  /** The card's content closed it: it does not open again until it has gone. */
  const dismissed = useRef(false);

  useEffect(watchPointer, []);
  useEffect(() => {
    if (!open) return;
    const escape = (event: KeyboardEvent) => {
      const popover = card.current;
      // A Tooltip's own Escape closes it alone (the menu's comes from outside the card). Listened for before React Aria,
      // which stops the event.
      if (
        event.key !== 'Escape' ||
        !popover ||
        !(event.target instanceof Element) ||
        !popover.contains(event.target) ||
        describedByTooltip(event.target)
      )
        return;
      event.preventDefault();
      const name = popover.id ? document.querySelector<HTMLElement>(`[aria-controls="${popover.id}"]`) : null;
      setOpen(false);
      if (!name) return;
      quiet.current = true;
      name.addEventListener('blur', () => (quiet.current = false), { once: true });
      name.focus();
    };
    document.addEventListener('keydown', escape, true);
    return () => document.removeEventListener('keydown', escape, true);
  }, [open]);

  const control = useMemo<NameCardControl>(
    () => ({
      close: () => {
        dismissed.current = true;
        setOpen(false);
      },
    }),
    [],
  );

  function openChange(next: boolean) {
    // A card its content closed (Report, Block) stays closed while it fades out: its menu gives focus back to its
    // trigger in the card as the menu goes, and the pointer may rest on the card, either of which asks it to open again.
    if (next && dismissed.current && card.current?.isConnected) return;
    if (next) dismissed.current = false;
    if (next && (lastPointer === 'touch' || (quiet.current && lastPointer === 'keyboard'))) return;
    setOpen(next);
  }

  return (
    <PreviewTrigger
      ref={card}
      trigger={children}
      open={open}
      onOpenChange={openChange}
      placement="bottom-start"
      className="pb-name-card"
      aria-label={label}
    >
      <cards.Card target={target} control={control} />
    </PreviewTrigger>
  );
}
