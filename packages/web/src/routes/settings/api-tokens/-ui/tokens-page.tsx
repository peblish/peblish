import { isAdminScope, tokenLimit, type ApiScope } from '@peblish/schema/api/scopes';
import { Badge } from '@peblish/ui/components/badge';
import { Button } from '@peblish/ui/components/button';
import { ButtonLink } from '@peblish/ui/components/button-link';
import { Card } from '@peblish/ui/components/card';
import { Dialog } from '@peblish/ui/components/dialog';
import { EmptyState } from '@peblish/ui/components/empty-state';
import { FactList } from '@peblish/ui/components/fact-list';
import { Link } from '@peblish/ui/components/link';
import { Notice } from '@peblish/ui/components/notice';
import { Text } from '@peblish/ui/components/text';
import { absoluteDate, Time } from '@peblish/ui/components/time';
import { getRouteApi } from '@tanstack/react-router';
import { useState } from 'react';
import { translatePlural } from '../../../../i18n/translate.ts';
import { useTranslate } from '../../../../i18n/use-translate.ts';
import { SettingsLayout, SettingsSection } from '../../account/-nav.tsx';
import type { TokenCard, TokensData } from '../-load.ts';
import { asTokenError, isModScope, newTokenPath, tokensPath, type TokenError } from '../-shared.ts';
import { sendTokenForm } from './send.ts';

const root = getRouteApi('__root__');
type Translate = ReturnType<typeof useTranslate>['t'];

/** A token's powers in a few words ("Read, see moderation, moderate"), for its card and the dialog. */
export const summary = (t: Translate, scopes: readonly ApiScope[]) => {
  const words = scopes.map((scope) => t('tokens', `short.${scope}`)).join(', ');
  return words.charAt(0).toUpperCase() + words.slice(1);
};

const day = 24 * 60 * 60 * 1000;
/** Days until a token lapses, shown on its card from two weeks before. */
const daysLeft = (token: TokenCard) => Math.ceil((Date.parse(token.expiresAt) - Date.now()) / day);

/** The tab: what tokens are, the count against the limit, New token, and the tokens as cards; the new one first, once. */
export function TokensPage({ data, search }: { data: TokensData; search: { error?: string; revoked?: number | string } }) {
  const { t } = useTranslate();
  const { shell } = root.useLoaderData();
  const error = asTokenError(search.error);
  const full = data.live >= tokenLimit;
  const created = data.created && data.tokens.find((token) => token.id === data.created?.id);
  const newButton = full ? (
    <Text as="p" size="sm" color="muted">
      {t('tokens', 'full', { limit: tokenLimit })}
    </Text>
  ) : (
    <div className="settings__actions">
      <ButtonLink href={newTokenPath} variant="primary">
        {t('tokens', 'new')}
      </ButtonLink>
    </div>
  );
  return (
    <SettingsLayout admin={data.admin} title={t('tokens', 'title')}>
      {created && data.created && <ShownOnce token={created} secret={data.created.token} />}
      <SettingsSection id="tokens" title={t('tokens', 'list.title')}>
        {search.revoked && (
          <Notice tone="success" role="status">
            {t('tokens', 'revoked')}
          </Notice>
        )}
        {error && (
          <Notice tone="danger" role="alert">
            {t('tokens', `error.${error}`)}
          </Notice>
        )}
        {data.api ? (
          <>
            <Text as="p">
              {t('tokens', 'intro.lead', { site: shell.siteName })}{' '}
              <Text variant="label" size="md">
                {t('tokens', 'intro.strong')}
              </Text>{' '}
              {t('tokens', 'intro.rest')}
            </Text>
            <Text as="p" size="sm" color="muted">
              {data.live === 0
                ? t('tokens', 'count.none', { limit: tokenLimit })
                : t('tokens', 'count', { count: data.live, limit: tokenLimit })}
            </Text>
          </>
        ) : (
          <Notice>{t('tokens', 'off')}</Notice>
        )}
        {data.tokens.length === 0 ? (
          data.api && (
            <EmptyState
              title={t('tokens', 'empty.title')}
              action={
                <ButtonLink href={newTokenPath} variant="primary">
                  {t('tokens', 'new')}
                </ButtonLink>
              }
            >
              {t('tokens', 'empty.body')}
            </EmptyState>
          )
        ) : (
          <>
            {data.api && newButton}
            <ul className="tok-cards" aria-label={t('tokens', 'cards')}>
              {data.tokens.map((token) => (
                <li key={token.id}>
                  <TokenCardView token={token} fresh={token.id === created?.id} />
                </li>
              ))}
            </ul>
          </>
        )}
      </SettingsSection>
    </SettingsLayout>
  );
}

function Badges({ token, fresh }: { token: TokenCard; fresh: boolean }) {
  const { t } = useTranslate();
  return (
    <>
      {token.scopes.some(isAdminScope) && <Badge tone="admin">{t('tokens', 'badge.admin')}</Badge>}
      {token.scopes.some(isModScope) && <Badge tone="moderator">{t('tokens', 'badge.mod')}</Badge>}
      {fresh && <Badge tone="success">{t('tokens', 'badge.new')}</Badge>}
      {token.revokedAt ? (
        <Badge tone="neutral">{t('tokens', 'badge.revoked')}</Badge>
      ) : (
        token.expired && <Badge tone="neutral">{t('tokens', 'badge.expired')}</Badge>
      )}
    </>
  );
}

function Expires({ token }: { token: TokenCard }) {
  const { locale } = useTranslate();
  const left = daysLeft(token);
  return (
    <>
      <Time iso={token.expiresAt} locale={locale} format="date" />
      {!token.expired && left <= 14 && (
        <>
          {' '}
          <Badge tone="warning">{translatePlural(locale, 'tokens', 'daysLeft', left)}</Badge>
        </>
      )}
    </>
  );
}

function LastUsed({ token }: { token: TokenCard }) {
  const { locale, t } = useTranslate();
  return token.lastUsedAt ? <Time iso={token.lastUsedAt} locale={locale} format="date" /> : t('tokens', 'never');
}

/** A token's card; a revoked or expired one has no Revoke and is not a `token` to the browser specs. */
function TokenCardView({ token, fresh }: { token: TokenCard; fresh: boolean }) {
  const { locale, t } = useTranslate();
  const dead = token.revokedAt !== null || token.expired;
  return (
    <Card.Root variant="outlined" padding="sm" className="tok-card" data-testid={dead ? 'dead-token' : 'token'}>
      <div className="tok-card__head">
        <Text variant="label" size="md">
          <bdi>{token.name}</bdi>
        </Text>
        <Badges token={token} fresh={fresh} />
      </div>
      <div className="tok-can">
        <Text size="sm">{summary(t, token.scopes)}</Text>
        <Text variant="mono" size="sm" color="muted">
          {token.scopes.join(' ')}
        </Text>
      </div>
      <FactList
        size="xs"
        items={[
          { key: 'created', label: t('tokens', 'fact.created'), value: <Time iso={token.createdAt} locale={locale} format="date" /> },
          { key: 'used', label: t('tokens', 'fact.used'), value: <LastUsed token={token} /> },
          token.revokedAt
            ? { key: 'revoked', label: t('tokens', 'fact.revoked'), value: <Time iso={token.revokedAt} locale={locale} format="date" /> }
            : { key: 'expires', label: t('tokens', token.expired ? 'fact.expired' : 'fact.expires'), value: <Expires token={token} /> },
        ]}
      />
      {!dead && (
        <div className="tok-card__foot">
          <Revoke token={token} />
        </div>
      )}
    </Card.Root>
  );
}

/**
 * Revoke: a form that posts the token's id in its address. Once hydrated the press asks first, in a Dialog;
 * without script it revokes at once (the Dialog needs script).
 */
function Revoke({ token }: { token: TokenCard }) {
  const { t } = useTranslate();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<TokenError>();
  const action = `${tokensPath}?${new URLSearchParams({ token: token.id })}`;
  async function confirm() {
    if (busy) return;
    setBusy(true);
    const answer = await sendTokenForm(action, new URLSearchParams({ intent: 'revoke' }));
    if ('redirect' in answer) {
      // A full load, as the settings forms do: the list comes back without the token, with the notice.
      window.location.assign(answer.redirect);
      return;
    }
    setError(answer.error);
    setBusy(false);
  }
  return (
    <>
      <form
        method="post"
        action={action}
        onSubmit={(event) => {
          event.preventDefault();
          setError(undefined);
          setOpen(true);
        }}
      >
        <Button
          type="submit"
          variant="neutral"
          size="sm"
          name="intent"
          value="revoke"
          aria-label={t('tokens', 'revoke.label', { name: token.name })}
        >
          {t('tokens', 'revoke')}
        </Button>
      </form>
      {open && (
        <Dialog
          open
          onOpenChange={(next) => !next && !busy && setOpen(false)}
          title={t('tokens', 'revoke.title', { name: token.name })}
          contentClassName="tok-dialog"
          actions={
            <>
              <Button variant="neutral" onActivate={() => setOpen(false)} disabled={busy}>
                {t('tokens', 'revoke.cancel')}
              </Button>
              <Button variant="danger" onActivate={() => void confirm()} pending={busy} aria-busy={busy}>
                {t('tokens', 'revoke.confirm')}
              </Button>
            </>
          }
        >
          <Text as="p">{t('tokens', 'revoke.body')}</Text>
          <FactList
            size="xs"
            items={[
              { key: 'can', label: t('tokens', 'fact.can'), value: summary(t, token.scopes) },
              { key: 'used', label: t('tokens', 'fact.used'), value: <LastUsed token={token} /> },
            ]}
          />
          {error && (
            <Notice tone="danger" role="alert">
              {t('tokens', `error.${error}`)}
            </Notice>
          )}
        </Dialog>
      )}
    </>
  );
}

/** The token, once (the recovery codes' card on the security page): Copy, and the reminder it will not show again. */
function ShownOnce({ token, secret }: { token: TokenCard; secret: string }) {
  const { locale, t } = useTranslate();
  const [copied, setCopied] = useState(false);
  return (
    <Card.Root variant="filled" padding="sm" className="settings__body tok-once" role="status">
      <Text as="p" variant="title" size="sm">
        {t('tokens', 'once.title')}
      </Text>
      <Text as="p" size="sm">
        <bdi>{token.name}</bdi> · {summary(t, token.scopes)} ·{' '}
        {t('tokens', 'once.expires', { date: absoluteDate(token.expiresAt, locale) })}
      </Text>
      <Text as="p" variant="mono" className="tok-secret" data-testid="new-token">
        {secret}
      </Text>
      <div className="settings__actions">
        <Button
          variant="neutral"
          onActivate={() => {
            void navigator.clipboard.writeText(secret).then(() => setCopied(true));
          }}
        >
          {copied ? t('tokens', 'once.copied') : t('tokens', 'once.copy')}
        </Button>
      </div>
      <Text as="p" size="sm">
        <Text variant="label" size="sm">
          {t('tokens', 'once.never')}
        </Text>{' '}
        {t('tokens', 'once.keep')}
      </Text>
      <Link href={tokensPath}>{t('tokens', 'once.done')}</Link>
    </Card.Root>
  );
}
