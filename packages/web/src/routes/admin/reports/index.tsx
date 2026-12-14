import { removeFromReportAs, resolveReportsAs, routeReportsAs } from '@peblish/core/reports/actions';
import type { ReportTarget } from '@peblish/core/reports/types';
import { Uuid } from '@peblish/schema/ids';
import { Button } from '@peblish/ui/components/button';
import { Handle } from '@peblish/ui/components/handle';
import { EmptyState } from '@peblish/ui/components/empty-state';
import { LinkTabs } from '@peblish/ui/components/link-tabs';
import { Notice } from '@peblish/ui/components/notice';
import { Pager } from '@peblish/ui/components/pager';
import { RailLinks } from '@peblish/ui/components/rail-links';
import { RailPanel } from '@peblish/ui/components/rail-panel';
import { Select } from '@peblish/ui/components/select';
import { Text } from '@peblish/ui/components/text';
import { createFileRoute, redirect } from '@tanstack/react-router';
import { type } from 'arktype';
import { useTranslate } from '../../../i18n/use-translate.ts';
import { forbidden, formSession, principalOf, readForm, safeRedirect, sameOrigin } from '../../../server/auth.ts';
import { useRouteHydrated } from '../../../shell/hydration.ts';
import { Rail } from '../../../shell/rail.tsx';
import { SearchText } from '../../auth/-route.ts';
import { answer } from '../../report/-form.ts';
import { asReportError, errorKey } from '../../report/-ui/errors.ts';
import { loadQueue } from './-load.ts';
import { queueHref, type QueueView } from './-href.ts';
import { QueueGroups } from './-ui/groups.tsx';
import queueCss from './-ui/queue.css?url';
import { headTitle } from '../../../shell/title.ts';
import { AdminPage, ownHeader } from '../-page.tsx';
import { adminPending } from '../-pending.tsx';
import { alwaysFresh } from '../../../shell/kept-pages.ts';

// /admin/reports: the report queue, open to moderators (their communities' groups, and their
// own escalations read only) and to admins (everything). The admin layout draws the tab bar and
// admits nobody, so this page checks who may look: signed out is a redirect, anyone else who
// moderates nothing is a 403. Actions are plain form posts to this URL: 303 back to the queue,
// or back with ?error=<code>; once hydrated they post by fetch and reload the data.
//
// Blur by default: the quote of reported content is in the markup but blurred, unselectable and
// hidden from assistive technology until Show. There is never an image in the queue.

const Search = type({
  'tab?': 'string',
  'community?': SearchText,
  'sort?': 'string',
  'cursor?': SearchText,
  'show?': 'string',
  'details?': 'string',
  'remove?': 'string',
  'error?': 'string',
});

const Target = type(/^(post|comment|actor):[0-9a-f-]{36}$/);
const Body = type({
  intent: "'resolve' | 'dismiss' | 'remove' | 'escalate' | 'back'",
  target: 'string',
  audience: "'moderators' | 'admins'",
  'note?': 'string',
  'rule?': 'string',
  'explanation?': 'string',
  'back?': 'string',
});

export const Route = createFileRoute('/admin/reports/')({
  validateSearch: Search,
  loaderDeps: ({ search }) => search,
  // Always fresh (shell/kept-pages.ts): every arrival asks for the queue as it is now.
  ...alwaysFresh,
  loader: async ({ deps }) => {
    const data = await loadQueue({ data: deps });
    if (data.access === 'signed-out') {
      throw redirect({
        to: '/auth/sign-in',
        search: { redirect: queueHref({ tab: 'open', community: null, sort: 'oldest' }) },
        statusCode: 303,
      });
    }
    return data;
  },
  head: (context) => ({ meta: headTitle(context, 'reports', 'queue.title'), links: [{ rel: 'stylesheet', href: queueCss }] }),
  staticData: ownHeader,
  pendingComponent: adminPending((t) => t('reports', 'queue.title'), 'list', { root: true }),
  component: Queue,
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (!sameOrigin(request)) return forbidden();
        const { session } = await formSession(request);
        const cookies = session?.setCookies ?? [];
        const form = Body(await readForm(request));
        const base = '/admin/reports';
        if (form instanceof type.errors) return answer(request, cookies, { error: 'form.invalid', back: base });
        // The way back is a queue address (its tab, community and sort), serialised by safeRedirect so a
        // Location can carry it; anything else goes to the queue itself.
        const checked = safeRedirect(form.back, new URL(request.url).origin);
        const back = checked.startsWith(`${base}?`) || checked === base ? checked : base;
        if (!session) return answer(request, cookies, { redirect: `/auth/sign-in?${new URLSearchParams({ redirect: back })}` });
        const parsed = Target(form.target);
        if (parsed instanceof type.errors) return answer(request, cookies, { error: 'form.invalid', back });
        const [kind, id] = parsed.split(':') as ['post' | 'comment' | 'actor', string];
        if (!Uuid.allows(id)) return answer(request, cookies, { error: 'form.invalid', back });
        const target: ReportTarget = { kind, id };
        const key = { target, audience: form.audience };
        const principal = principalOf(session.view);
        const note = form.note?.trim() || null;
        const result =
          form.intent === 'resolve' || form.intent === 'dismiss'
            ? await resolveReportsAs(principal, key, { resolution: form.intent === 'resolve' ? 'resolved' : 'dismissed', note })
            : form.intent === 'remove'
              ? await removeFromReportAs(principal, key, { rule: Number(form.rule), explanation: form.explanation ?? '' })
              : await routeReportsAs(principal, key, form.intent === 'escalate' ? 'admins' : 'moderators');
        if (!result.ok) return answer(request, cookies, { error: asReportError(result.reason) ?? 'generic', back });
        return answer(request, cookies, { redirect: back });
      },
    },
  },
});

function Queue() {
  const { t } = useTranslate();
  useRouteHydrated();
  const data = Route.useLoaderData();
  const search = Route.useSearch();
  if (data.access !== 'ok') {
    return (
      <AdminPage title={t('reports', 'queue.title')} className="rq-page">
        <Notice tone="danger" role="alert">
          {t('reports', 'queue.notStaff')}
        </Notice>
      </AdminPage>
    );
  }
  const view: QueueView = {
    tab: data.tab,
    community: data.community,
    sort: data.sort,
    // Kept in every row link and form's way back, so a later page stays that page; the tabs and the filter drop it.
    cursor: search.cursor ?? null,
    show: search.show ?? null,
    details: search.details ?? null,
    remove: search.remove ?? null,
  };
  const tabs = data.admin
    ? (['open', 'escalated', 'admins', 'resolved', 'dismissed'] as const)
    : (['open', 'escalated', 'resolved', 'dismissed'] as const);
  const error = asReportError(search.error);
  return (
    <>
      <AdminPage title={t('reports', 'queue.title')} className="rq-page" root>
        <Text as="p" size="sm" color="muted">
          {t('reports', data.admin ? 'queue.intro.admin' : 'queue.intro.moderator')}
        </Text>
        <LinkTabs
          aria-label={t('reports', 'queue.tabs')}
          items={tabs.map((tab) => ({
            to: queueHref(view, { tab, cursor: null, show: null, details: null, remove: null }),
            label: t('reports', `queue.tab.${tab}`),
            active: tab === data.tab,
          }))}
        />
        {/* Keyed on the address's filter: the selects start from it, and a choice in the rail is a client navigation
            that would otherwise leave them showing the one before, so Apply would undo it. */}
        <form method="get" action="/admin/reports" className="rq-filter" key={`${data.community ?? ''} ${data.sort}`}>
          <input type="hidden" name="tab" value={data.tab} />
          <Select
            name="community"
            size="sm"
            label={t('reports', 'queue.community')}
            defaultValue={data.community ?? ''}
            items={[
              { id: '', label: t('reports', 'queue.community.all') },
              ...data.communities.map((community) => ({ id: community.id, label: `!${community.handle}` })),
            ]}
          />
          <Select
            name="sort"
            size="sm"
            label={t('reports', 'queue.sort')}
            defaultValue={data.sort}
            items={(['oldest', 'newest', 'most'] as const).map((sort) => ({ id: sort, label: t('reports', `queue.sort.${sort}`) }))}
          />
          <Button type="submit" variant="neutral" size="sm">
            {t('reports', 'queue.apply')}
          </Button>
        </form>
        {error && (
          <Notice tone="danger" role="alert">
            {t('reports', errorKey(error))}
          </Notice>
        )}
        {data.groups.length === 0 ? (
          <EmptyState title={t('reports', data.tab === 'open' ? 'queue.empty.open' : 'queue.empty.other')} />
        ) : (
          <QueueGroups groups={data.groups} tab={data.tab} admin={data.admin} view={view} now={data.now} />
        )}
        {data.next && (
          <Pager
            aria-label={t('reports', 'queue.pages')}
            next={{
              href: queueHref(view, { cursor: data.next, show: null, details: null, remove: null }),
              label: t('reports', 'queue.more'),
            }}
          />
        )}
      </AdminPage>
      {data.communities.length > 0 && (
        <Rail label={t('shell', 'rail.label')}>
          <RailPanel title={t('reports', data.admin ? 'queue.rail.admin' : 'queue.rail.moderator')}>
            <RailLinks
              items={data.communities.map((community) => ({
                key: community.id,
                href: queueHref(view, { community: community.id, cursor: null, show: null, details: null, remove: null }),
                label: <Handle prefix="!" handle={community.handle} />,
                current: community.id === data.community,
              }))}
            />
          </RailPanel>
        </Rail>
      )}
    </>
  );
}
