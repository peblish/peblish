import { Dialog } from '@peblish/ui/components/dialog';
import { IconButton } from '@peblish/ui/components/icon-button';
import { InfoIcon } from '@peblish/ui/components/icons';
import { Popover } from '@peblish/ui/components/popover';
import { useHydrated } from '@peblish/ui/composer/use-hydrated.ts';
import { useState, useSyncExternalStore, type ReactNode } from 'react';

const phoneQuery = '(max-width: 859.98px)';
const watchPhone = (onChange: () => void) => {
  const query = matchMedia(phoneQuery);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
};

/** Whether the window is a phone's (shell.css's 860px), kept current; false on the server and while hydrating. */
const usePhone = () =>
  useSyncExternalStore(
    watchPhone,
    () => matchMedia(phoneQuery).matches,
    () => false,
  );

/**
 * The (i) in a view header's trailing actions that opens what the rail holds where the rail has given way (shell.css
 * shows it only then, by the rail's own container query): `children` are the rail's panels, the same components
 * the route's <Rail> renders, and `label` is the rail's name ("About this feed"), which names the button and what it
 * opens. A Mux Popover under the button on a computer, a Mux Dialog as a bottom sheet on a phone, holding the panels
 * as the same faint tiles as the rail's, the rail's gap apart (shell.css); Escape, an outside press or the sheet's
 * close button shut either, and focus goes back to the button. The popover takes the page's scheme from Mux
 * (`colorScheme="inherit"`, following a change while open) and sits on its raised surface: without it, Mux gives a
 * Popover the page's inverted strong surface, on which the panels' text does not read. It needs scripts: disabled
 * until the page has hydrated, and hidden without them (shell.css).
 */
export function RailInfo({ label, children }: { label: string; children: ReactNode }) {
  const hydrated = useHydrated();
  const phone = usePhone();
  const [open, setOpen] = useState(false);
  const button = (
    <IconButton variant="ghost" aria-label={label} disabled={!hydrated}>
      <InfoIcon aria-hidden="true" />
    </IconButton>
  );
  const body = <div className="pb-rail-info__body">{children}</div>;
  return (
    <span className="pb-rail-info">
      {phone ? (
        <Dialog presentation="sheet" title={label} trigger={button} open={open} onOpenChange={setOpen}>
          {body}
        </Dialog>
      ) : (
        <Popover aria-label={label} trigger={button} placement="bottom-end" colorScheme="inherit" open={open} onOpenChange={setOpen}>
          {body}
        </Popover>
      )}
    </span>
  );
}
