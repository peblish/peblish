import { changeCustomCodeAs, customCodeAdmin, customCodeOn, type CustomCodeAdminField } from '@peblish/core/settings/custom-code';
import { customCodeFields, customCodeFits, customCodeText, utf8Bytes, type CustomCodeField } from '@peblish/schema/custom-code';
import { Button } from '@peblish/ui/components/button';
import { Input } from '@peblish/ui/components/input';
import { Link } from '@peblish/ui/components/link';
import { TextArea } from '@peblish/ui/components/mux-text-area';
import { Notice } from '@peblish/ui/components/notice';
import { Text } from '@peblish/ui/components/text';
import { createFileRoute, redirect } from '@tanstack/react-router';
import { createServerFn } from '@tanstack/react-start';
import { setResponseStatus } from '@tanstack/react-start/server';
import { type } from 'arktype';
import { useRef, useState } from 'react';
import { useTranslate } from '../../../i18n/use-translate.ts';
import { forbidden, formSession, pageSession, principalOf, readForm, sameOrigin } from '../../../server/auth.ts';
import { useRouteHydrated } from '../../../shell/hydration.ts';
import { adminPaths } from '../../../shell/paths.ts';
import { SearchText } from '../../auth/-route.ts';
import { AdminPage, ownHeader } from '../-page.tsx';
import { adminPending } from '../-pending.tsx';
import { accessOf } from '../settings/-access.ts';
import { useSendOnce } from '../settings/-banner.tsx';
import { adminHead } from '../settings/-head.ts';
import { AccessNotice, SectionTitle } from '../settings/-ui.tsx';

// /admin/custom-code (Andrew's pick B, 2026-12-12, with three fields): the warning once at the top, then the
// header, the footer and the CSS stacked across the column (side by side, a provider's script tag no longer fits
// a line), each its own plain form with its own Save and who changed it last. A save answers 303 to ?saved=<field> at its form, or back with ?error=<reason>&field=<field>;
// hydrated, a form past 256 KB says so and posts nothing, keeping what was typed. Any admin with two-factor on
// (core settings/custom-code.ts); each change is a public modlog row, its before and after for admins only. Where the code goes: server/custom-code.ts.

const path = adminPaths.customCode;
const Search = type({ 'saved?': SearchText, 'error?': SearchText, 'field?': SearchText });
const Post = type({ field: type.enumerated(...customCodeFields), code: 'string' });
/** A form post's body past this is refused before it is read: 256 KB of UTF-8 is at most 768 KB form-encoded. */
const MAX_BODY = 1024 * 1024;

const loadCustomCode = createServerFn({ method: 'GET' }).handler(async () => {
  const session = await pageSession();
  if (!session) throw redirect({ to: '/auth/sign-in', search: { redirect: path } });
  const access = accessOf(session);
  if (access !== 'ok') {
    setResponseStatus(403);
    return { access } as const;
  }
  const read = await customCodeAdmin(principalOf(session.view));
  if (!read.ok) {
    setResponseStatus(403);
    return { access: 'not-admin' } as const;
  }
  return { access, fields: read.fields, on: customCodeOn() } as const;
});

export const Route = createFileRoute('/admin/custom-code/')({
  validateSearch: Search,
  loader: () => loadCustomCode(),
  head: adminHead('customCode.title'),
  staticData: ownHeader,
  pendingComponent: adminPending((t) => t('admin', 'customCode.title'), 'form'),
  component: CustomCode,
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (!sameOrigin(request)) return forbidden();
        const { session, reply } = await formSession(request);
        if (!session) return reply({ redirect: `/auth/sign-in?redirect=${encodeURIComponent(path)}` });
        const back = (search: Record<string, string>, field?: CustomCodeField) =>
          reply({ redirect: `${path}?${new URLSearchParams(search)}${field ? `#${field}` : ''}` });
        if (accessOf(session) !== 'ok') return back({ error: 'auth.admin_required' });
        if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY) return back({ error: 'custom_code.too_large' });
        const post = Post(await readForm(request));
        if (post instanceof type.errors) return back({ error: 'settings.invalid' });
        const result = await changeCustomCodeAs(principalOf(session.view), post.field, post.code);
        if (result.ok) return back({ saved: post.field }, post.field);
        return back({ error: result.reason, field: post.field }, post.field);
      },
    },
  },
});

function CustomCode() {
  const { t } = useTranslate();
  const data = Route.useLoaderData();
  const search = Route.useSearch();
  useRouteHydrated();
  if (data.access !== 'ok') return <AccessNotice access={data.access} title={t('admin', 'customCode.title')} />;
  const answer = (field: CustomCodeField) => ({
    saved: search.saved === field,
    error: search.field === field ? search.error : undefined,
  });
  const form = (field: CustomCodeField) => <CodeForm key={field} field={field} stored={data.fields[field]} {...answer(field)} />;
  return (
    <AdminPage title={t('admin', 'customCode.title')} className="adm-page">
      {search.error && !search.field && (
        <Notice role="alert" tone="danger">
          {t('admin', search.error === 'custom_code.too_large' ? 'customCode.tooLarge' : 'settings.failed')}
        </Notice>
      )}
      {!data.on && (
        <Notice role="status" tone="warning">
          {t('admin', 'customCode.off')}
        </Notice>
      )}
      <Notice tone="warning" title={t('admin', 'customCode.warning.title')}>
        {t('admin', 'customCode.warning')}
      </Notice>
      {customCodeFields.map(form)}
    </AdminPage>
  );
}

/** A size as the hint says it: bytes under 1 KB, else KB to one decimal. */
function useSize() {
  const { t, locale } = useTranslate();
  return (bytes: number) =>
    bytes < 1024
      ? t('admin', 'customCode.size.bytes', { count: String(bytes) })
      : t('admin', 'customCode.size.kb', { count: new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(bytes / 1024) });
}

/** One field's form: its title, what its save said, the code, its size, who changed it last, and Save. */
function CodeForm({
  field,
  stored,
  saved,
  error,
}: {
  field: CustomCodeField;
  stored: CustomCodeAdminField;
  saved: boolean;
  error: string | undefined;
}) {
  const { t, locale } = useTranslate();
  const size = useSize();
  const [code, setCode] = useState(stored.value);
  // Too large: the server said so, or the form found it before posting (and kept what was typed).
  const [tooLarge, setTooLarge] = useState(error === 'custom_code.too_large');
  const { sending, onSubmit } = useSendOnce();
  const area = useRef<HTMLTextAreaElement>(null);
  const bytes = utf8Bytes(customCodeText(code));
  const titleId = `custom-code-${field}`;
  const when = stored.changedAt
    ? new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }).format(new Date(stored.changedAt))
    : null;
  return (
    <form
      id={field}
      className="adm-form adm-code"
      method="post"
      action={path}
      noValidate
      aria-labelledby={titleId}
      onSubmit={(event) => {
        if (!customCodeFits(customCodeText(code))) {
          event.preventDefault();
          setTooLarge(true);
          area.current?.focus();
          return;
        }
        onSubmit(event);
      }}
    >
      <SectionTitle id={titleId}>{t('admin', `customCode.${field}`)}</SectionTitle>
      {saved && (
        <Notice role="status" tone="success">
          {t('admin', 'settings.saved')}
        </Notice>
      )}
      {error && error !== 'custom_code.too_large' && (
        <Notice role="alert" tone="danger">
          {t('admin', 'settings.failed')}
        </Notice>
      )}
      <Input.Input type="hidden" name="field" value={field} />
      <TextArea.Root
        value={code}
        onChange={(next) => {
          setCode(next);
          setTooLarge(false);
        }}
        invalid={tooLarge}
      >
        <TextArea.Label>{t('admin', `customCode.${field}.label`)}</TextArea.Label>
        <TextArea.TextArea
          ref={area}
          name="code"
          rows={field === 'css' ? 16 : 12}
          wrap="off"
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          className="adm-code__area"
        />
        <TextArea.Description>{t('admin', `customCode.${field}.hint`, { size: size(bytes) })}</TextArea.Description>
        {tooLarge && <TextArea.Error>{t('admin', 'customCode.tooLarge')}</TextArea.Error>}
      </TextArea.Root>
      {stored.changedBy && when && (
        <Text as="p" size="sm" color="muted">
          {t('admin', 'customCode.changed', { who: `@${stored.changedBy}`, when })}{' '}
          <Link href="/modlog?action=site">{t('admin', 'customCode.modlog')}</Link>
        </Text>
      )}
      <div className="adm-actions">
        <Text color="muted" size="sm">
          {t('admin', 'settings.save.hint')}
        </Text>
        <Button type="submit" variant="primary" pending={sending}>
          {t('admin', 'customCode.save')}
        </Button>
      </div>
    </form>
  );
}
