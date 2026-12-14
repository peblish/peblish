import { IconButton } from '@peblish/ui/components/icon-button';
import { MoonIcon, SunIcon } from '@peblish/ui/components/icons';
import { useHydrated } from '@peblish/ui/composer/use-hydrated.ts';
import { toScheme } from '@peblish/ui/theme/root';
import { useSyncExternalStore } from 'react';
import { useTranslate } from '../i18n/use-translate.ts';
import { usePrefs } from './prefs.tsx';

const darkQuery = '(prefers-color-scheme: dark)';
const watchOsScheme = (onChange: () => void) => {
  const query = matchMedia(darkQuery);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
};

/** Whether the operating system asks for dark, kept current; false on the server and while hydrating. */
const useOsDark = () =>
  useSyncExternalStore(
    watchOsScheme,
    () => matchMedia(darkQuery).matches,
    () => false,
  );

/**
 * A visitor's light and dark switch, at the foot of the desktop sidebar, open or folded, and of the phone
 * drawer (shell.tsx): a Mux IconButton drawing Lucide's Sun or Moon for the scheme shown, its glyph a nav
 * icon (shell.css), pressed when dark. The display cookie (usePrefs) stays the one source of the scheme,
 * and PrefsProvider writes it to <html>. For a stored 'system' it shows the operating system's scheme,
 * which the server cannot know, so the server and the hydrating render show light and the browser settles
 * it after. A press stores light or dark. It needs scripts: without them it is hidden and the stored
 * scheme still renders (shell.css). A signed-in person chooses on the Account settings tab.
 */
export function ThemeToggle() {
  const { t } = useTranslate();
  const { prefs, setPrefs } = usePrefs();
  const scheme = toScheme(prefs.scheme);
  const osDark = useOsDark();
  const hydrated = useHydrated();
  const dark = scheme === 'system' ? hydrated && osDark : scheme === 'dark';
  const Glyph = dark ? MoonIcon : SunIcon;
  return (
    <IconButton
      className="pb-theme"
      variant="ghost"
      aria-label={t('shell', 'theme.toggle')}
      aria-pressed={dark}
      onActivate={() => setPrefs({ scheme: dark ? 'light' : 'dark' })}
    >
      {/* Mux's nav icon class: the sidebar's own icon size and rest colour, in either scheme. */}
      <Glyph className="muxui-sidebar__nav-icon" />
    </IconButton>
  );
}
