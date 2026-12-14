import type { GoogleAdminView } from '@peblish/core/identity/google-config';
import { Badge } from '@peblish/ui/components/badge';
import { Button } from '@peblish/ui/components/button';
import { Link } from '@peblish/ui/components/link';
import { Notice } from '@peblish/ui/components/notice';
import { Text } from '@peblish/ui/components/text';
import { useHydrated } from '@peblish/ui/composer/use-hydrated.ts';
import { useState } from 'react';
import { translatePlural } from '../../../i18n/translate.ts';
import { useTranslate } from '../../../i18n/use-translate.ts';

// What the Sign-in tab and its Google page share: Google's state as one word, its badge, the
// redirect URI to register, the members line and the privacy reminder (Andrew's pick B, 2026-12-13).

/** Google's OAuth clients page in Google Cloud, as Google's web-server OAuth guide links it. */
export const GOOGLE_CLIENTS = 'https://console.developers.google.com/auth/clients';
/** The privacy page in the admin Pages editor, where the reminder sends the admin. */
export const PRIVACY_EDITOR = '/admin/pages/privacy/en';

/** `broken`: saved on, but its secret no longer unseals, so nobody is offered Google. */
export type GoogleState = 'server' | 'on' | 'off' | 'none' | 'broken';

export function googleState(google: GoogleAdminView): GoogleState {
  if (google.source === 'server') return 'server';
  if (!google.clientId && !google.secretSaved) return 'none';
  if (!google.enabled) return 'off';
  return google.active ? 'on' : 'broken';
}

const tones = { server: 'neutral', on: 'success', off: 'warning', none: 'neutral', broken: 'danger' } as const;

export function GoogleBadge({ state }: { state: GoogleState }) {
  const { t } = useTranslate();
  return <Badge tone={tones[state]}>{t('admin', `signin.state.${state}`)}</Badge>;
}

/** The address to register with Google, Copy once scripts run (plain selectable text before), and the way to Google's page. */
export function RedirectUri({ uri }: { uri: string }) {
  const { t } = useTranslate();
  const hydrated = useHydrated();
  const [copied, setCopied] = useState(false);
  return (
    <div className="adm-uri">
      <Text as="p" variant="label" size="md">
        {t('admin', 'google.uri')}
      </Text>
      <div className="adm-uri__row">
        <Text variant="mono" size="sm" className="adm-uri__value" data-testid="google-return-uri">
          {uri}
        </Text>
        {hydrated && (
          <Button size="sm" variant="neutral" onActivate={() => void navigator.clipboard.writeText(uri).then(() => setCopied(true))}>
            {copied ? t('admin', 'google.copied') : t('admin', 'google.copy')}
          </Button>
        )}
      </div>
      <Text as="p" size="sm" color="muted">
        {t('admin', 'google.uri.hint')} <Link href={GOOGLE_CLIENTS}>{t('admin', 'google.console')}</Link>
      </Text>
    </div>
  );
}

/** Who has Google linked, and what that means in this state. */
export function MembersLine({ google, state }: { google: GoogleAdminView; state: GoogleState }) {
  const { t, locale } = useTranslate();
  if (google.linked === 0) return <Text size="sm">{t('admin', 'google.linked.none')}</Text>;
  const linked = translatePlural(locale, 'admin', 'google.linked', google.linked);
  const after =
    state === 'off' || state === 'none'
      ? t('admin', 'google.offLine')
      : translatePlural(locale, 'admin', 'google.noPassword', google.withoutPassword);
  return <Text size="sm">{`${linked} ${after}`}</Text>;
}

/** While members are offered Google, the privacy page must say so. */
export function PrivacyReminder() {
  const { t } = useTranslate();
  return (
    <Notice tone="neutral">
      {t('admin', 'google.privacy')} <Link href={PRIVACY_EDITOR}>{t('admin', 'google.privacy.link')}</Link>
    </Notice>
  );
}
