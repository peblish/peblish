import type { CommunityCard, PersonCard } from '@peblish/schema/cards';
import type { ReactNode } from 'react';
import { Avatar } from './avatar.tsx';
import { Badge } from './badge.tsx';
import { ButtonLink } from './button-link.tsx';
import { FactList, type Fact } from './fact-list.tsx';
import { BidiText, Handle, neutraliseBidi } from './handle.tsx';
import { BanIcon, CopyLinkIcon, EllipsisIcon, FlagIcon, ShieldBanIcon, UserXIcon } from './icons.tsx';
import { Link } from './link.tsx';
import { Menu } from './menu.tsx';
import { Text } from './text.tsx';
import { Tooltip } from './tooltip.tsx';

// The insides of the hover cards (Andrew's layout B): the picture with the actions across from it,
// the name and handle under it, the first lines of the About or bio, the counts, and for a community
// its moderators and, along its foot, Join (or Sign in to join) at the card's width; a remote one says
// what this server holds. The picture, name and handle are one link to the page, and each moderator's
// picture links to their profile. Presentational: the page passes
// the summary, the words and the controls, and loads this module when a card first opens.

/** The quiet "…" and its menu: Copy link, Report and Block, and under Mod tools Ban (a person, for a moderator of the row's community). */
export interface NameCardMenuProps {
  labels: { more: string; list: string; copy: string; report: string; block: string; modTools: string };
  onCopy: () => void;
  /** Left out where there is nothing to report or block (one's own card). */
  onReport?: (() => void) | undefined;
  onBlock?: (() => void) | undefined;
  ban?: { label: string; onBan: () => void } | null | undefined;
  /** Block's glyph: a person's or a community's. */
  kind: 'community' | 'person';
}

function Choice({ icon, label }: { icon: ReactNode; label: string }) {
  return (
    <span className="pb-feed-menu__choice">
      {icon}
      <Text className="pb-feed-menu__choice-label">{label}</Text>
    </span>
  );
}

export function NameCardMenu({ labels, onCopy, onReport, onBlock, ban, kind }: NameCardMenuProps) {
  return (
    <Menu.Root>
      <Menu.Trigger iconOnly size="sm" aria-label={labels.more}>
        <EllipsisIcon />
      </Menu.Trigger>
      <Menu.Popup placement="bottom-end">
        <Menu.List aria-label={labels.list}>
          <Menu.Item id="copy" textValue={labels.copy} onAction={onCopy}>
            <Choice icon={<CopyLinkIcon className="pb-feed-menu__choice-icon" />} label={labels.copy} />
          </Menu.Item>
          {onReport && (
            <Menu.Item id="report" textValue={labels.report} onAction={onReport}>
              <Choice icon={<FlagIcon className="pb-feed-menu__choice-icon" />} label={labels.report} />
            </Menu.Item>
          )}
          {onBlock && (
            <Menu.Item id="block" textValue={labels.block} onAction={onBlock}>
              <Choice
                icon={
                  kind === 'person' ? (
                    <UserXIcon className="pb-feed-menu__choice-icon" />
                  ) : (
                    <BanIcon className="pb-feed-menu__choice-icon" />
                  )
                }
                label={labels.block}
              />
            </Menu.Item>
          )}
          {ban && (
            <Menu.Section title={labels.modTools}>
              <Menu.Item id="ban" textValue={ban.label} onAction={ban.onBan}>
                <Choice icon={<ShieldBanIcon className="pb-feed-menu__choice-icon" />} label={ban.label} />
              </Menu.Item>
            </Menu.Section>
          )}
        </Menu.List>
      </Menu.Popup>
    </Menu.Root>
  );
}

/**
 * The picture and under it the name and the handle, as one link to the page (named `label`, the name and
 * handle), and the actions across from the picture. The actions follow the link, since a link cannot
 * hold them; the grid in name-card.css lays them over its row.
 */
function Head({
  href,
  label,
  src,
  initial,
  actions,
  name,
  handle,
}: {
  href: string;
  label: string;
  src: string | null;
  initial: string;
  actions: ReactNode;
  name: ReactNode;
  handle: ReactNode;
}) {
  return (
    <div className="pb-name-card__head">
      <Link href={href} aria-label={label} className="pb-name-card__self pb-link-quiet">
        <Avatar.Root size="lg" className="pb-name-card__avatar" aria-hidden="true">
          {src && <Avatar.Image src={src} alt="" decoding="async" />}
          <Avatar.Fallback>{initial}</Avatar.Fallback>
        </Avatar.Root>
        <span className="pb-name-card__id">
          {name}
          <Text size="sm" color="muted" className="pb-name-card__handle">
            {handle}
          </Text>
        </span>
      </Link>
      {actions && <div className="pb-name-card__actions">{actions}</div>}
    </div>
  );
}

/** The About or bio's first three lines. */
function Excerpt({ text }: { text: string | null }) {
  return (
    text && (
      <Text as="p" size="sm" className="pb-name-card__about">
        {text}
      </Text>
    )
  );
}

function Note({ children }: { children: ReactNode }) {
  return (
    children && (
      <Text as="p" size="xs" color="muted" className="pb-name-card__note">
        {children}
      </Text>
    )
  );
}

/** What an action did ("Link copied") or why it failed, read out politely. Always in the card, so a change is announced. */
function Status({ children }: { children: ReactNode }) {
  return (
    <Text role="status" size="xs" color="muted" className="pb-name-card__status">
      {children}
    </Text>
  );
}

export interface CommunityCardLabels {
  subscribers: string;
  posts: string;
  created: string;
  moderators: string;
  /** "Sign in to join", for a signed-out viewer. */
  signIn: string;
}

export function CommunityCardBody({
  card,
  labels,
  facts,
  note,
  join,
  menu,
  signInHref,
  status,
}: {
  card: CommunityCard;
  labels: CommunityCardLabels;
  /** The counts and the date as the page words them (a remote community's are what this server holds). */
  facts: { subscribers: string; posts: string; created: string };
  /** A remote community's home and the copy's age: "shore.example · local copy refreshed 2 h ago". */
  note?: string | null | undefined;
  /** The Join control, for a signed-in viewer who is not banned: along the card's foot, at its width. */
  join?: ReactNode;
  /** The "…" menu, across from the picture. */
  menu?: ReactNode;
  /** Where a signed-out viewer signs in and comes back. */
  signInHref?: string | undefined;
  status?: ReactNode;
}) {
  const items: Fact[] = [
    { key: 'subscribers', label: labels.subscribers, value: facts.subscribers },
    { key: 'posts', label: labels.posts, value: facts.posts },
    { key: 'created', label: labels.created, value: facts.created },
  ];
  // A banned viewer gets neither, and no foot.
  const foot =
    join ||
    (signInHref && (
      <ButtonLink href={signInHref} size="sm">
        {labels.signIn}
      </ButtonLink>
    ));
  return (
    <div className="pb-name-card__body">
      <Head
        href={card.href}
        label={`${neutraliseBidi(card.title, '')} !${neutraliseBidi(card.handle)}`}
        src={card.iconSrc}
        initial={card.initial}
        actions={menu}
        name={
          <Text variant="label" size="md" className="pb-name-card__name">
            <BidiText text={card.title} />
          </Text>
        }
        handle={<Handle prefix="!" handle={card.handle} />}
      />
      <Excerpt text={card.about} />
      <FactList layout="inline" size="xs" items={items} className="pb-name-card__facts" />
      {card.moderators.length > 0 && (
        <div className="pb-name-card__mods">
          <Text variant="label" size="xs" color="muted">
            {labels.moderators}
          </Text>
          <span className="pb-name-card__stack">
            {card.moderators.map((moderator) => {
              const handle = `@${neutraliseBidi(moderator.handle)}`;
              // The picture is the link's only content, so the handle names it and shows on hover and focus.
              return (
                <Tooltip
                  key={moderator.handle}
                  content={handle}
                  trigger={
                    <Link href={moderator.href} aria-label={handle} className="pb-name-card__mod pb-link-quiet">
                      <Avatar.Root size="sm" aria-hidden="true">
                        <Avatar.Fallback>{moderator.initial}</Avatar.Fallback>
                      </Avatar.Root>
                    </Link>
                  }
                />
              );
            })}
          </span>
        </div>
      )}
      <Note>{note}</Note>
      <Status>{status}</Status>
      {/* Last, so it is also the last stop on Tab. */}
      {foot && <div className="pb-name-card__foot">{foot}</div>}
    </div>
  );
}

export interface PersonCardLabels {
  moderator: string;
  joined: string;
  posts: string;
  comments: string;
  home: string;
}

export function PersonCardBody({
  card,
  labels,
  facts,
  moderator = false,
  home,
  note,
  menu,
  status,
}: {
  card: PersonCard;
  labels: PersonCardLabels;
  /** The Mod badge, as the row the card was opened from shows it. */
  moderator?: boolean | undefined;
  facts: { joined: string; posts: string; comments: string };
  /** A remote person's home and the copy's age: "quay.example, copy refreshed 5 h". */
  home?: string | null | undefined;
  /** Under a remote person's counts: "Counts are what this server holds." */
  note?: string | null | undefined;
  /** The "…" menu, across from the picture, for a signed-in viewer. The header link is the way to the profile. */
  menu?: ReactNode;
  status?: ReactNode;
}) {
  const items: Fact[] = [
    { key: 'joined', label: labels.joined, value: facts.joined },
    { key: 'posts', label: labels.posts, value: facts.posts },
    { key: 'comments', label: labels.comments, value: facts.comments },
  ];
  return (
    <div className="pb-name-card__body">
      <Head
        href={card.href}
        label={`${neutraliseBidi(card.displayName, '')} @${neutraliseBidi(card.handle)}`}
        src={card.iconSrc}
        initial={card.initial}
        actions={menu}
        name={
          <span className="pb-name-card__title">
            <Text variant="label" size="md" className="pb-name-card__name">
              <BidiText text={card.displayName} />
            </Text>
            {moderator && <Badge tone="moderator">{labels.moderator}</Badge>}
          </span>
        }
        handle={<Handle prefix="@" handle={card.handle} />}
      />
      <Excerpt text={card.bio} />
      <FactList layout="inline" size="xs" items={items} className="pb-name-card__facts" />
      {home && (
        <FactList layout="inline" size="xs" items={[{ key: 'home', label: labels.home, value: home }]} className="pb-name-card__facts" />
      )}
      <Note>{note}</Note>
      <Status>{status}</Status>
    </div>
  );
}
