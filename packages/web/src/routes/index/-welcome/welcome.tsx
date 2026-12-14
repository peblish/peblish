import { ButtonLink } from '@peblish/ui/components/button-link';
import { Handle } from '@peblish/ui/components/handle';
import {
  BookOpenIcon,
  LogInIcon,
  MessagesSquareIcon,
  SproutIcon,
  UserPlusIcon,
  WaypointsIcon,
  type IconProps,
} from '@peblish/ui/components/icons';
import { Link } from '@peblish/ui/components/link';
import { Text } from '@peblish/ui/components/text';
import { getRouteApi } from '@tanstack/react-router';
import { useId, type ComponentType, type ReactNode } from 'react';
import { useTranslate } from '../../../i18n/use-translate.ts';
import type { MessageKey } from '../../../i18n/translate.ts';
import { directoryPaths } from '../../../shell/paths.ts';
import type { WelcomeData } from './load.ts';

// The signed-out welcome above the home feed (B1, icons above): what the site is, three reasons, the ways in,
// and the fediverse route. Every signed-out visit shows it (it cannot be hidden); the server draws it, so it works
// the same without scripts. welcome.css lays it out; on a phone the reasons keep their labels and drop their sentences.

const root = getRouteApi('__root__');

type Reason = { key: 'talk' | 'servers' | 'create' | 'read'; Icon: ComponentType<IconProps> };

const talk: Reason = { key: 'talk', Icon: MessagesSquareIcon };
const servers: Reason = { key: 'servers', Icon: WaypointsIcon };
const third = { create: { key: 'create', Icon: SproutIcon }, read: { key: 'read', Icon: BookOpenIcon } } satisfies Record<
  WelcomeData['third'],
  Reason
>;

/** `message` with its `{name}` placeholder drawn as `part` (translate leaves a placeholder it was given no value for). */
function withPart(message: string, name: string, part: ReactNode): ReactNode {
  const [before, after] = message.split(`{${name}}`);
  return (
    <>
      {before}
      {part}
      {after}
    </>
  );
}

export function Welcome({ welcome }: { welcome: WelcomeData }) {
  const { t } = useTranslate();
  const site = root.useLoaderData({ select: (data) => data.shell.siteName });
  const titleId = useId();
  const reasons = [talk, servers, third[welcome.third]];
  const text = (key: MessageKey<'feeds'>) => t('feeds', key, { site });
  const signInLabel = t('feeds', 'welcome.signIn');
  return (
    <section className="welcome" aria-labelledby={titleId}>
      <div className="welcome__intro">
        <Text as="h2" variant="title" size="sm" id={titleId} className="welcome__title">
          {text('welcome.title')}
        </Text>
        <Text as="p" className="welcome__lede">
          {text('welcome.lede')}
        </Text>
      </div>
      <ul className="welcome__reasons">
        {reasons.map(({ key, Icon }) => (
          <li key={key} className="welcome__reason">
            <span className="welcome__tile">
              <Icon className="welcome__icon" />
            </span>
            <Text as="p" variant="label" size="sm">
              {text(`welcome.${key}.label`)}
            </Text>
            <Text as="p" size="sm" color="muted" className="welcome__why">
              {text(`welcome.${key}.body`)}
            </Text>
          </li>
        ))}
      </ul>
      {welcome.signUp === 'open' ? (
        <>
          <div className="welcome__actions">
            <ButtonLink href="/auth/sign-up">
              <UserPlusIcon />
              <Text className="pb-action__label">{t('feeds', 'welcome.signUp')}</Text>
            </ButtonLink>
            <ButtonLink href={directoryPaths.browse} variant="neutral">
              {t('feeds', 'welcome.browse')}
            </ButtonLink>
          </div>
          <Text as="p" size="sm">
            {withPart(t('feeds', 'welcome.open'), 'signIn', <Link href="/auth/sign-in">{signInLabel}</Link>)}
          </Text>
        </>
      ) : (
        <>
          <div className="welcome__actions">
            <ButtonLink href={directoryPaths.browse}>{t('feeds', 'welcome.browse')}</ButtonLink>
            <ButtonLink href="/auth/sign-in" variant="neutral">
              <LogInIcon />
              <Text className="pb-action__label">{signInLabel}</Text>
            </ButtonLink>
          </div>
          <Text as="p" size="sm">
            {welcome.example
              ? withPart(t('feeds', 'welcome.paused'), 'address', <Handle prefix="!" handle={welcome.example} />)
              : t('feeds', 'welcome.paused.noExample')}
          </Text>
        </>
      )}
    </section>
  );
}
