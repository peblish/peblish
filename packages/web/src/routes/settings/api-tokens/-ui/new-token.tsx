import { isAdminScope, isStaffScope, tokenLimit, tokenNameMax, type ApiScope } from '@peblish/schema/api/scopes';
import { Button } from '@peblish/ui/components/button';
import { ButtonLink } from '@peblish/ui/components/button-link';
import { CheckboxGroup } from '@peblish/ui/components/checkbox-group';
import { Link } from '@peblish/ui/components/link';
import { Checkbox as MuxCheckbox } from '@peblish/ui/components/mux-checkbox';
import { LinkedDisclosure } from '@peblish/ui/components/linked-disclosure';
import { Notice } from '@peblish/ui/components/notice';
import { RadioField } from '@peblish/ui/components/radio-field';
import { RadioGroup } from '@peblish/ui/components/radio-group';
import { Select } from '@peblish/ui/components/select';
import { Text } from '@peblish/ui/components/text';
import { TextField } from '@peblish/ui/components/text-field';
import { useHydrated } from '@peblish/ui/composer/use-hydrated.ts';
import { getRouteApi } from '@tanstack/react-router';
import { useRef, useState, type FormEvent } from 'react';
import { useTranslate } from '../../../../i18n/use-translate.ts';
import { Field } from '../../../auth/-ui/form.tsx';
import { SettingsLayout, SettingsSection } from '../../account/-nav.tsx';
import type { NewTokenData } from '../-load.ts';
import {
  asTokenError,
  expiryDays,
  newTokenPath,
  presetIds,
  presets,
  scopeGroups,
  tokensPath,
  type Preset,
  type TokenError,
} from '../-shared.ts';
import { sendTokenForm } from './send.ts';

const root = getRouteApi('__root__');

// expires stays a number when the address holds one: the router would write a string back as "90".
type NewTokenSearch = { error?: string; exact?: number | string; preset?: string; expires?: number | string };

/**
 * New token: a name, a preset (Read only, and Moderation bot and Admin tool for those who can use them), "Choose
 * exactly" behind a disclosure for the full grouped list, and the expiry. The form only mirrors core's rules.
 */
export function NewTokenPage({ data, search }: { data: NewTokenData; search: NewTokenSearch }) {
  const { t } = useTranslate();
  return (
    <SettingsLayout admin={data.admin} title={t('tokens', 'new.title')}>
      <SettingsSection id="new-token" title={t('tokens', 'new')}>
        <Text as="p" size="sm" color="muted">
          {t('tokens', 'form.lead')}
        </Text>
        {!data.api ? (
          <Notice>{t('tokens', 'off')}</Notice>
        ) : data.full ? (
          <Notice tone="warning">{t('tokens', 'full', { limit: tokenLimit })}</Notice>
        ) : (
          <TokenForm data={data} initialError={asTokenError(search.error)} search={search} />
        )}
      </SettingsSection>
    </SettingsLayout>
  );
}

/** Why admin scopes cannot be chosen in this session, with what to do; nothing when they can. */
function AdminLock({ data }: { data: NewTokenData }) {
  const { t } = useTranslate();
  if (data.adminScopes === 'session') return <Notice tone="warning">{t('tokens', 'lock.session')}</Notice>;
  if (data.adminScopes === 'two-factor-off')
    return (
      <Notice tone="warning">
        {t('tokens', 'lock.off')} <Link href="/settings/security#two-factor">{t('tokens', 'lock.offLink')}</Link>
      </Notice>
    );
  return null;
}

/** A refused form's error is about the code: the field starts empty again, for the next one. */
const codeErrors: readonly (TokenError | undefined)[] = ['token.code_invalid', 'token.code_locked'];

function TokenForm({ data, initialError, search }: { data: NewTokenData; initialError: TokenError | undefined; search: NewTokenSearch }) {
  const { t } = useTranslate();
  const { shell } = root.useLoaderData();
  const [error, setError] = useState(initialError);
  const [busy, setBusy] = useState(false);
  // Set from the press until the answer is in, so a second press, or Enter in the name, posts nothing meanwhile.
  const sending = useRef(false);
  const canModerate = data.admin || shell.moderating > 0;
  const adminOpen = data.adminScopes === 'yes';
  const offered = presetIds.filter((id) => id === 'read' || (id === 'mod' && canModerate) || (id === 'admin' && data.adminScopes !== null));
  // A refused form without script comes back with its preset and expiry in the address.
  const startPreset = offered.find((id) => id === search.preset && (id !== 'admin' || adminOpen)) ?? 'read';
  const [preset, setPreset] = useState<Preset>(startPreset);
  // Open, the boxes decide and the form says so (exact=1); closed, the preset does, whatever the boxes hold.
  const exactAtFirst = search.exact !== undefined;
  const [exact, setExact] = useState(exactAtFirst);
  const [ticked, setTicked] = useState<readonly ApiScope[]>(presets[startPreset]);
  const [expires, setExpires] = useState<string>(expiryDays.find((days) => days === String(search.expires)) ?? '90');
  // The code field shows while an admin scope is chosen. Without script the choice cannot show or hide it, so
  // it is also in a <noscript> whenever the admin preset is open, and required only once hydrated.
  const hydrated = useHydrated();
  // Bumped by a refusal about the code, which empties the field.
  const [codeRound, setCodeRound] = useState(0);
  const groups = scopeGroups.filter((group) => !('who' in group) || (group.who === 'mod' ? canModerate : data.adminScopes !== null));
  // A moderation or admin scope caps the expiry at 90 days (tokenDays.staffMax).
  const chosen: readonly ApiScope[] = exact ? ticked : presets[preset];
  const staff = chosen.some(isStaffScope);
  const askCode = chosen.some(isAdminScope);
  const expiry = staff && expires === '365' ? '90' : expires;

  const codeField = (
    <Field
      key={codeRound}
      label={t('tokens', 'form.code')}
      hint={t('tokens', 'form.codeHint')}
      name="code"
      required={hydrated}
      inputMode="numeric"
      autoComplete="one-time-code"
      maxLength={6}
      placeholder="123456"
      className="auth-code"
    />
  );

  const choose = (id: Preset) => {
    setPreset(id);
    setTicked(presets[id]);
  };

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current) return;
    sending.current = true;
    const submitter = event.nativeEvent instanceof SubmitEvent ? event.nativeEvent.submitter : null;
    const body = new URLSearchParams();
    for (const [name, value] of new FormData(event.currentTarget, submitter)) if (typeof value === 'string') body.append(name, value);
    setBusy(true);
    const answer = await sendTokenForm(tokensPath, body);
    if ('redirect' in answer) {
      // A full load, as the settings forms do; the list takes the new token from the server, once.
      window.location.assign(answer.redirect);
      return;
    }
    setError(answer.error);
    if (codeErrors.includes(answer.error)) setCodeRound((round) => round + 1);
    setBusy(false);
    sending.current = false;
  }

  return (
    <form method="post" action={tokensPath} className="tok-form" aria-label={t('tokens', 'new')} aria-busy={busy} onSubmit={submit}>
      {error && (
        <Notice tone="danger" role="alert">
          {t('tokens', `error.${error}`)}
        </Notice>
      )}
      <TextField
        label={t('tokens', 'form.name')}
        name="name"
        required
        maxLength={tokenNameMax}
        autoComplete="off"
        description={t('tokens', 'form.nameHint')}
      />
      <RadioGroup label={t('tokens', 'form.can')} name="preset" value={preset} onChange={choose}>
        {offered.map((id) => {
          const locked = id === 'admin' && !adminOpen;
          return (
            <RadioField.Root key={id} value={id} disabled={locked}>
              <RadioField.Button>
                <RadioField.Indicator>
                  <RadioField.Dot />
                </RadioField.Indicator>
                {t('tokens', `preset.${id}`)}
              </RadioField.Button>
              <RadioField.Description>
                {t('tokens', `preset.${id}.line`)}{' '}
                {locked ? (
                  <Text size="sm" color="muted" className="tok-scope-names">
                    {t('tokens', 'preset.admin.locked')}
                  </Text>
                ) : (
                  <Text variant="mono" size="sm" color="muted" className="tok-scope-names">
                    {presets[id].join(' ')}
                  </Text>
                )}
              </RadioField.Description>
            </RadioField.Root>
          );
        })}
      </RadioGroup>
      <AdminLock data={data} />
      <LinkedDisclosure
        id="exact"
        title={t('tokens', 'exact')}
        openHref={`${newTokenPath}?exact=1#exact`}
        defaultExpanded={exactAtFirst}
        onExpandedChange={setExact}
      >
        <div className="tok-groups">
          {exact && <input type="hidden" name="exact" value="1" />}
          <Text as="p" size="sm" color="muted">
            {t('tokens', 'exact.lead')}
          </Text>
          {groups.map((group) => {
            const own: readonly ApiScope[] = group.scopes;
            return (
              <div key={group.id} className="tok-group">
                <CheckboxGroup
                  label={t('tokens', `group.${group.id}`)}
                  name="scopes"
                  value={ticked.filter((scope) => own.includes(scope))}
                  // From the previous state, so each group keeps the others' choices when several report in the
                  // same render (choices kept from before the script loaded).
                  onChange={(values) =>
                    setTicked((previous) => [
                      ...previous.filter((scope) => !own.includes(scope)),
                      ...own.filter((scope) => values.includes(scope)),
                    ])
                  }
                  disabled={group.id === 'admin' && !adminOpen}
                >
                  {group.scopes.map((scope) => (
                    <MuxCheckbox key={scope} value={scope}>
                      {t('tokens', `scope.${scope}`)}
                      <Text variant="mono" size="sm" color="muted" className="tok-scope-names">
                        {scope}
                      </Text>
                    </MuxCheckbox>
                  ))}
                </CheckboxGroup>
              </div>
            );
          })}
        </div>
      </LinkedDisclosure>
      <Select
        label={t('tokens', 'expires')}
        name="expires"
        value={expiry}
        onChange={setExpires}
        description={t('tokens', 'expires.hint')}
        items={expiryDays.map((days) => ({ id: days, label: t('tokens', `expires.${days}`), disabled: days === '365' && staff }))}
      />
      {/* Last, just before the press: a code lasts 30 seconds. */}
      {adminOpen && (askCode ? codeField : <noscript>{codeField}</noscript>)}
      <div className="settings__actions">
        <Button type="submit" variant="primary" name="intent" value="create" pending={busy}>
          {t('tokens', 'create')}
        </Button>
        <ButtonLink href={tokensPath} variant="neutral">
          {t('tokens', 'cancel')}
        </ButtonLink>
      </div>
    </form>
  );
}
