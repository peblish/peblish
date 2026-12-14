import { isActionGroup, type ActionGroup } from '@peblish/core/modlog/groups';
import { Disclosure } from '@peblish/ui/components/disclosure';
import { EmptyState } from '@peblish/ui/components/empty-state';
import { BidiText, Handle } from '@peblish/ui/components/handle';
import { Link } from '@peblish/ui/components/link';
import { Pager } from '@peblish/ui/components/pager';
import { RailLinks } from '@peblish/ui/components/rail-links';
import { RailPanel } from '@peblish/ui/components/rail-panel';
import { Text } from '@peblish/ui/components/text';
import { Time } from '@peblish/ui/components/time';
import { ListSkeleton, RailSkeleton } from '@peblish/ui/skeleton/skeletons';
import { createFileRoute, notFound } from '@tanstack/react-router';
import { Fragment } from 'react';
import { useTranslate } from '../../i18n/use-translate.ts';
import { useRouteHydrated } from '../../shell/hydration.ts';
import { Rail } from '../../shell/rail.tsx';
import { commentPath, communityPath, modlogEntryPath, postPath, userPath } from '../../shell/paths.ts';
import { headTitle } from '../../shell/title.ts';
import { ownHeader, PageHeader } from '../admin/-page.tsx';
import { loadModlog, modlogEntryValid, type CustomCodeChange, type LineView, type ModlogData, type ModlogSearch } from './-load.ts';
import { actionKey, banLength } from './-ui/labels.ts';
import modlogCss from './-ui/modlog.css?url';
import { placeholders, withNames } from './-ui/rich.tsx';

// /modlog: the moderation log as a stream (R2 pick modlog-feed). Entries grouped by day, two lines
// each, with a facet rail of counts. Built from Mux Text and Link and the shared Pager; every filter and page is a link,
// so the log reads and filters without JavaScript. Public rows for everyone; staff also see private rows.
// A community's moderators and the admins reach more of it (core/modlog/filters.ts ModlogViewer).

const truthy = (value: unknown) => value === true || value === 1 || value === '1' || value === 'true';
const text = (value: unknown) =>
  typeof value === 'string' && value !== '' ? value : typeof value === 'number' ? String(value) : undefined;

/** A lenient search: anything unreadable is left out, never an error page. */
export function parseModlogSearch(raw: Record<string, unknown>): ModlogSearch {
  const action = text(raw.action);
  const community = text(raw.community);
  const entry = text(raw.entry);
  const cursor = text(raw.cursor);
  return {
    ...(entry ? { entry } : {}),
    ...(community ? { community } : {}),
    ...(action && isActionGroup(action) ? { action } : {}),
    ...(truthy(raw.remote) ? { remote: true } : {}),
    ...(cursor ? { cursor } : {}),
  };
}

/** The address of the page for a set of choices; `cursor` pages, the rest filter and start over. */
function href(choice: {
  community?: string | undefined;
  action?: ActionGroup | undefined;
  remote?: boolean | undefined;
  cursor?: string | undefined;
}) {
  const query = new URLSearchParams();
  if (choice.community) query.set('community', choice.community);
  if (choice.action) query.set('action', choice.action);
  if (choice.remote) query.set('remote', '1');
  if (choice.cursor) query.set('cursor', choice.cursor);
  return query.size > 0 ? `/modlog?${query}` : '/modlog';
}

export const Route = createFileRoute('/modlog/')({
  validateSearch: parseModlogSearch,
  loaderDeps: ({ search }) => search,
  loader: ({ deps }) => {
    if (deps.entry !== undefined && !modlogEntryValid(deps.entry)) throw notFound();
    return loadModlog({ data: deps });
  },
  head: (context) => ({ meta: headTitle(context, 'modlog', 'title'), links: [{ rel: 'stylesheet', href: modlogCss }] }),
  staticData: ownHeader,
  pendingComponent: ModlogPending,
  component: ModlogPage,
});

/** The modlog's loading host: its header, rows for its lines, and the rail's blocks. */
function ModlogPending() {
  const { t } = useTranslate();
  const label = t('shell', 'loading.page');
  return (
    <>
      <main className="modlog-main" aria-busy="true">
        <PageHeader title={t('modlog', 'title')} />
        <div className="pb-page modlog">
          <ListSkeleton label={label} />
        </div>
      </main>
      <Rail label={label}>
        <RailSkeleton />
      </Rail>
    </>
  );
}

const groupOrder: ActionGroup[] = ['removals', 'bans', 'locks', 'community', 'site'];

function ModlogPage() {
  const { t, locale } = useTranslate();
  const data = Route.useLoaderData();
  useRouteHydrated();
  const { chosen } = data;
  const number = new Intl.NumberFormat(locale);
  const filtered = Boolean(chosen.communityHandle || chosen.group || chosen.remote || chosen.entry);
  const keep = { community: chosen.communityHandle ?? undefined, action: chosen.group ?? undefined, remote: chosen.remote || undefined };
  const days = groupByDay(data.lines);
  return (
    <>
      <main className="modlog-main">
        <PageHeader title={t('modlog', 'title')} />
        <div className="pb-page modlog">
          <div className="modlog-head">
            <Text>{chosen.community ? <Handle prefix="!" handle={chosen.community.handle} /> : t('modlog', 'allCommunities')}</Text>
            <Note>{t('modlog', 'timesInUtc')}</Note>
            {data.staff && <Note>{t('modlog', 'staffView')}</Note>}
            {!data.signedIn && <Note>{t('modlog', 'signedOut')}</Note>}
          </div>
          {/* Where the frame's rail gives way (under 62rem, and on a phone) the filters show here instead. */}
          <section className="modlog-facets" aria-label={t('modlog', 'rail.label')}>
            <Facets data={data} keep={keep} />
          </section>
          <div className="modlog-body">
            {data.lines.length === 0 ? (
              <EmptyState
                title={filtered ? t('modlog', 'noMatch') : t('modlog', 'empty')}
                action={filtered && <Link href="/modlog">{t('modlog', 'clearFilters')}</Link>}
                data-testid="modlog-empty"
              />
            ) : (
              days.map(({ day, lines }) => (
                <section key={day} aria-label={day}>
                  <Text as="h2" variant="title" size="sm" className="modlog-day">
                    {dayHeading(lines[0]!.entry.createdAt, locale)}
                  </Text>
                  {lines.map((line) => (
                    <Entry key={line.entry.id} line={line} />
                  ))}
                </section>
              ))
            )}
            {data.lines.length > 0 && (
              <Pager
                aria-label={t('modlog', 'older')}
                first={chosen.cursor ? { href: href(keep), label: t('modlog', 'newest') } : undefined}
                next={data.next ? { href: href({ ...keep, cursor: data.next }), label: t('modlog', 'older') } : undefined}
              >
                <Text size="sm" color="muted" data-testid="modlog-range">
                  {t('modlog', 'range', {
                    from: number.format(data.from),
                    to: number.format(data.from + data.lines.length - 1),
                    total: number.format(data.total),
                  })}
                </Text>
              </Pager>
            )}
            <Text as="p" size="sm" color="muted" className="modlog-legend">
              <Text size="sm" color="muted">
                <Text variant="label" size="sm">
                  {t('modlog', 'marker.relayed')}
                </Text>{' '}
                {t('modlog', 'legend.relayed')}
              </Text>
              <Text size="sm" color="muted">
                <Text variant="label" size="sm">
                  {t('modlog', 'marker.withheld')}
                </Text>{' '}
                {t('modlog', 'legend.withheld')}
              </Text>
              {data.staff && (
                <Text size="sm" color="muted">
                  <Text variant="label" size="sm">
                    {t('modlog', 'marker.private')}
                  </Text>{' '}
                  {t('modlog', 'legend.private')}
                </Text>
              )}
            </Text>
          </div>
        </div>
      </main>
      <Rail label={t('modlog', 'rail.label')}>
        <Facets data={data} keep={keep} />
      </Rail>
    </>
  );
}

/** The filters, community and action, each a RailPanel of links with their counts; every filter is a link. */
function Facets({
  data,
  keep,
}: {
  data: ModlogData;
  keep: { community: string | undefined; action: ActionGroup | undefined; remote: true | undefined };
}) {
  const { t, locale } = useTranslate();
  const number = new Intl.NumberFormat(locale);
  const { chosen, facets } = data;
  const communityTotal = facets.communities.reduce((sum, row) => sum + row.count, 0);
  const item = (key: string, label: React.ReactNode, count: number, target: string, current: boolean) => ({
    key,
    label,
    count: number.format(count),
    href: target,
    current,
  });
  return (
    <>
      <RailPanel title={t('modlog', 'rail.community')}>
        <RailLinks
          items={[
            item('all', t('modlog', 'rail.all'), communityTotal, href({ ...keep, community: undefined }), !chosen.communityHandle),
            ...facets.communities.map((row) => {
              const handle = row.label?.handle ?? row.apId;
              return item(
                row.id,
                <Handle prefix="!" handle={handle} />,
                row.count,
                href({ ...keep, community: handle }),
                chosen.community?.id === row.id,
              );
            }),
            item(
              'remote',
              t('modlog', 'rail.remote'),
              facets.remote,
              href({ ...keep, remote: chosen.remote ? undefined : true }),
              chosen.remote,
            ),
          ]}
        />
      </RailPanel>
      <RailPanel title={t('modlog', 'rail.action')}>
        <RailLinks
          items={groupOrder
            .filter((group) => group !== 'site' || data.staff || facets.groups.site > 0)
            .map((group) =>
              item(
                group,
                t('modlog', `group.${group}`),
                facets.groups[group],
                href({ ...keep, action: chosen.group === group ? undefined : group }),
                chosen.group === group,
              ),
            )}
        />
      </RailPanel>
    </>
  );
}

/**
 * The admin role's rows name their person inside the words ("Made @maple an admin"); a step-down,
 * the actor removing themselves, names nobody else. Null for any other action.
 */
function adminRoleLabel(t: ReturnType<typeof useTranslate>['t'], line: LineView): React.ReactNode {
  const { entry, target } = line;
  if (entry.action !== 'admin.grant' && entry.action !== 'admin.revoke') return null;
  const person = target?.kind === 'person' ? target.person : null;
  if (entry.action === 'admin.revoke' && person?.id && line.moderator?.id === person.id) return t('modlog', 'action.admin.step_down');
  const handle = person ? (
    person.id ? (
      <Link href={userPath(person)}>
        <Handle prefix="@" handle={person.handle} />
      </Link>
    ) : (
      <Handle prefix="@" handle={person.handle} />
    )
  ) : (
    t('modlog', 'target.gone')
  );
  const message = t('modlog', entry.action === 'admin.grant' ? 'action.admin.grant' : 'action.admin.revoke', { handle: '{handle}' });
  return message.split(/(\{handle\})/).map((piece, index) => (piece === '{handle}' ? <Fragment key={index}>{handle}</Fragment> : piece));
}

function Entry({ line }: { line: LineView }) {
  const { t, locale } = useTranslate();
  const { entry } = line;
  const length = banLength(line);
  const moderator = line.moderator;
  const host = new URL(entry.actorApId).host;
  const adminRole = adminRoleLabel(t, line);
  return (
    <article className="modlog-entry" data-testid="modlog-entry" data-action={entry.action}>
      <div className="modlog-l1">
        <Text size="sm" color="muted" className="modlog-time">
          <Time iso={entry.createdAt} locale={locale} format="time" />
        </Text>
        <Text variant="label">
          {!entry.public && <Marker>{t('modlog', 'marker.private')} </Marker>}
          {line.customCode
            ? t('modlog', `action.settings.custom.${line.customCode.field}`)
            : (adminRole ?? t('modlog', actionKey(entry.action, line.target, entry.details)))}
          {length && (
            <>
              ,{' '}
              {length.kind === 'permanent'
                ? t('modlog', 'ban.permanent')
                : length.kind === 'days'
                  ? length.count === 1
                    ? t('modlog', 'ban.days.one', { count: 1 })
                    : t('modlog', 'ban.days.other', { count: length.count })
                  : t('modlog', 'ban.until', {
                      date: new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }).format(
                        new Date(length.at),
                      ),
                    })}
            </>
          )}
        </Text>
        {!adminRole && <Target line={line} />}
      </div>
      <div className="modlog-l2">
        {moderator && (!line.relayed || line.staff) ? (
          moderator.id ? (
            <Link className="pb-link-muted" href={userPath(moderator)}>
              <Handle prefix="@" handle={moderator.handle} />
            </Link>
          ) : (
            <Handle prefix="@" handle={moderator.handle} />
          )
        ) : (
          <Text>{t('modlog', 'moderator.on', { host })}</Text>
        )}
        {line.relayed && <Marker> {t('modlog', 'marker.relayed')}</Marker>}
        <Text className="modlog-reason">
          {' · '}
          {entry.reasonWithheld ? (
            <>
              <Marker>{t('modlog', 'marker.withheld')}</Marker> <Note>{t('modlog', 'withheld.why', { host })}</Note>
            </>
          ) : entry.reason ? (
            entry.reason
          ) : (
            <Note>{t('modlog', 'reason.none')}</Note>
          )}
          {entry.details.removeContent && (
            <Note>
              {' · '}
              {t('modlog', 'ban.removed', { posts: entry.details.removedPosts ?? 0, comments: entry.details.removedComments ?? 0 })}
            </Note>
          )}
        </Text>
      </div>
      {line.customCode?.changes && <CustomCodeChanges id={entry.id} changes={line.customCode.changes} />}
    </article>
  );
}

/**
 * A custom code change's text before and after, for admins (modlog/-load.ts customCodeChange): in full on the
 * entry's own view, and a link to that view in a list.
 */
function CustomCodeChanges({ id, changes }: { id: string; changes: NonNullable<CustomCodeChange['changes']> }) {
  const { t } = useTranslate();
  if (changes === 'entry')
    return (
      <div className="modlog-l2">
        <Link href={modlogEntryPath(id)}>{t('modlog', 'changes.toggle')}</Link>
      </div>
    );
  const side = (label: string, text: string) => (
    <div className="modlog-change">
      <Note>{label}</Note>
      {text ? (
        <Text as="div" variant="mono" size="sm" className="modlog-code">
          {text}
        </Text>
      ) : (
        <Note>{t('modlog', 'changes.empty')}</Note>
      )}
    </div>
  );
  return (
    <Disclosure className="modlog-l2 modlog-changes" title={t('modlog', 'changes.toggle')} defaultExpanded>
      <div className="modlog-diff">
        {side(t('modlog', 'changes.before'), changes.before)}
        {side(t('modlog', 'changes.after'), changes.after)}
      </div>
    </Disclosure>
  );
}

function Target({ line }: { line: LineView }) {
  const { t } = useTranslate();
  const { target, community } = line;
  if (!target) return null;
  switch (target.kind) {
    case 'post':
    case 'comment': {
      const path =
        target.kind === 'post'
          ? target.postId
            ? postPath(target.postId)
            : null
          : target.postId && target.commentId
            ? commentPath(target.postId, target.commentId)
            : null;
      // A title or excerpt, possibly from another server.
      const name =
        target.label !== null ? <BidiText text={target.label} /> : path ? t('modlog', 'target.hidden') : t('modlog', 'target.gone');
      return (
        <Text className="modlog-target">
          <Note>{t('modlog', `target.${target.kind}`)}</Note> {path ? <Link href={path}>{name}</Link> : name}
          <Note>
            {target.author && <> {named(t, 'target.by', { author: `@${target.author.handle}` })}</>}
            {community && <> {named(t, 'target.in', { community: `!${community.handle}` })}</>}
          </Note>
        </Text>
      );
    }
    case 'person':
      return (
        <Text className="modlog-target">
          <Note>{t('modlog', 'target.person')}</Note>{' '}
          {target.person.id ? (
            <Link href={userPath(target.person)}>
              <Handle prefix="@" handle={target.person.handle} />
            </Link>
          ) : (
            <Handle prefix="@" handle={target.person.handle} />
          )}
          {community && <Note> {named(t, 'target.in', { community: `!${community.handle}` })}</Note>}
        </Text>
      );
    case 'community':
      return (
        <Text className="modlog-target">
          <Note>{t('modlog', 'target.community')}</Note>{' '}
          <Link href={communityPath(target.community)}>
            <Handle prefix="!" handle={target.community.handle} />
          </Link>
        </Text>
      );
    case 'instance':
      return (
        <Text className="modlog-target">
          <Note>{t('modlog', 'target.instance')}</Note> <BidiText text={target.host} />
        </Text>
      );
  }
}

/** A message naming a handle from another server, the handle isolated in it. */
const named = (t: ReturnType<typeof useTranslate>['t'], key: 'target.by' | 'target.in', names: Record<string, string>) =>
  withNames(t('modlog', key, placeholders(names)), names);

/** Secondary text: times, counts, hints. */
const Note = ({ children }: { children: React.ReactNode }) => (
  <Text size="sm" color="muted">
    {children}
  </Text>
);

/** A marker on an entry ([mods only], [relayed], [withheld]): small muted label text. */
const Marker = ({ children }: { children: React.ReactNode }) => (
  <Text variant="label" size="sm" color="muted">
    {children}
  </Text>
);

/** Day by day in UTC, in the order given (newest first). */
function groupByDay(lines: LineView[]) {
  const days: { day: string; lines: LineView[] }[] = [];
  for (const line of lines) {
    const day = line.entry.createdAt.slice(0, 10);
    const last = days.at(-1);
    if (last?.day === day) last.lines.push(line);
    else days.push({ day, lines: [line] });
  }
  return days;
}

const dayHeading = (iso: string, locale: string) =>
  new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(iso),
  );
