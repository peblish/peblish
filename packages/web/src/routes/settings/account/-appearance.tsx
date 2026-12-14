import { Text } from '@peblish/ui/components/text';
import { ToggleButton, ToggleButtonGroup } from '@peblish/ui/components/toggle-button-group';
import { useHydrated } from '@peblish/ui/composer/use-hydrated.ts';
import { schemes, toScheme, type Scheme } from '@peblish/ui/theme/root';
import { useTranslate } from '../../../i18n/use-translate.ts';
import { usePrefs } from '../../../shell/prefs.tsx';
import { SettingsSection } from './-nav.tsx';

/**
 * Appearance on the Account tab, above Delete account: System, Light or Dark as one Mux ToggleButtonGroup. Controlled,
 * so the gallery can show it without changing its own scheme (each sample with its own `id`). It needs scripts: the tab passes `disabled`
 * until hydration, and with scripts off the whole section is not shown (settings.css). A visitor has the
 * light and dark switch at the foot of the sidebar (shell/theme-toggle.tsx) instead.
 */
export function AppearanceChoice({
  id = 'appearance',
  value,
  onChange,
  disabled = false,
}: {
  id?: string;
  value: Scheme;
  onChange: (scheme: Scheme) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslate();
  const label = t('shell', 'theme.menu');
  return (
    <SettingsSection id={id} title={label} className="settings__appearance">
      <ToggleButtonGroup
        aria-label={label}
        selectionMode="single"
        disallowEmptySelection
        disabled={disabled}
        selectedIds={[value]}
        onSelectionChange={([id]) => {
          const scheme = schemes.find((choice) => choice === id);
          if (scheme) onChange(scheme);
        }}
      >
        {schemes.map((choice) => (
          <ToggleButton key={choice} id={choice}>
            {t('shell', `theme.${choice}`)}
          </ToggleButton>
        ))}
      </ToggleButtonGroup>
      <Text as="p" color="muted" size="sm">
        {t('settings', 'appearance.hint')}
      </Text>
    </SettingsSection>
  );
}

/** The viewer's stored scheme (prefs.scheme, the display cookie), applied at once as it changes. */
export function AppearanceSection() {
  const { prefs, setPrefs } = usePrefs();
  const hydrated = useHydrated();
  return <AppearanceChoice value={toScheme(prefs.scheme)} onChange={(scheme) => setPrefs({ scheme })} disabled={!hydrated} />;
}
