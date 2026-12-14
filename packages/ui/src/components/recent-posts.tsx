import { useId, useState } from 'react';
import { Badge } from './badge.tsx';
import { Button } from './button.tsx';
import { BidiText, Handle, neutraliseBidi } from './handle.tsx';
import { Image } from './image.tsx';
import { Link } from './link.tsx';
import { NsfwCoverMark } from './nsfw-cover.tsx';
import { RowAvatar } from './row-avatar.tsx';
import { Text } from './text.tsx';
import { Time } from './time.tsx';

/** One post the reader opened lately, as the page resolved it (the pictures through the proxy rule, as a feed row's). */
export interface RecentPostItem {
  id: string;
  href: string;
  title: string;
  /** The community's handle (`news`, `news@lemmy.world`). */
  community: string;
  communityAvatarSrc: string | null;
  communityInitial: string;
  publishedAt: string;
  nsfw: boolean;
  nsfl: boolean;
  score: number;
  comments: number;
  /** The picture to draw, or null; a sensitive post's is never sent. */
  thumbnailSrc: string | null;
  /** A sensitive post that has a picture: the cover's glyph stands in its place. */
  covered: boolean;
}

export interface RecentPostsLabels {
  nsfw: string;
  nsfl: string;
  /** "12 points", "1 point". */
  points: (count: number) => string;
  /** "3 comments", "1 comment". */
  comments: (count: number) => string;
  more: string;
  fewer: string;
}

/** Rows shown before Show more. */
const folded = 5;

/**
 * The posts a reader opened lately, for a rail panel: the first five, and Show more (a real button, with
 * aria-expanded) for the rest. Each row opens its post through one link, its title, which stretches over the
 * whole row (recent-posts.css), so the link's name is the title it shows; its meta line and counts describe it.
 * The row: the community's avatar and handle, the age and the flags, as a feed row's meta line has them; the
 * title on at most two lines; the score and comments; and the post's picture at the end, or for a sensitive
 * post the cover's glyph (a feed row never blurs, and this row has no Show). A handle too wide for the tile is
 * cut (recent-posts.css), so the link's `title` gives it whole on a hover anywhere on the row; read out, the
 * handle comes once, whole, from the meta line its description points to (the description wins over `title`).
 */
export function RecentPosts({
  posts,
  labels,
  locale,
  now,
}: {
  posts: readonly RecentPostItem[];
  labels: RecentPostsLabels;
  locale: string;
  now: Date;
}) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const shown = open ? posts : posts.slice(0, folded);
  return (
    <>
      <ul id={listId} className="pb-recent">
        {shown.map((post) => (
          <li key={post.id}>
            <RecentPostRow post={post} labels={labels} locale={locale} now={now} />
          </li>
        ))}
      </ul>
      {posts.length > folded && (
        <Button
          variant="ghost"
          size="sm"
          className="pb-recent__more"
          aria-expanded={open}
          aria-controls={listId}
          onActivate={() => setOpen(!open)}
        >
          {open ? labels.fewer : labels.more}
        </Button>
      )}
    </>
  );
}

function RecentPostRow({ post, labels, locale, now }: { post: RecentPostItem; labels: RecentPostsLabels; locale: string; now: Date }) {
  const id = useId();
  const [meta, counts] = [`${id}-meta`, `${id}-counts`];
  return (
    <div className="pb-recent__row">
      <Text id={meta} size="xs" color="muted" className="pb-recent__meta">
        <span className="pb-recent__community">
          <RowAvatar src={post.communityAvatarSrc} initial={post.communityInitial} />
          <Handle prefix="!" handle={post.community} />
        </span>
        {/* The dot travels with the age, so a wrapped line never ends on it. */}
        <span className="pb-recent__when">
          <Text size="xs" aria-hidden="true">
            ·
          </Text>
          <Time iso={post.publishedAt} locale={locale} now={now} />
        </span>
        {post.nsfw && <Badge kind="nsfw">{labels.nsfw}</Badge>}
        {post.nsfl && <Badge kind="nsfl">{labels.nsfl}</Badge>}
      </Text>
      <Text variant="label" size="sm" className="pb-recent__title">
        <Link
          href={post.href}
          className="pb-recent__link pb-link-quiet"
          aria-describedby={`${meta} ${counts}`}
          title={neutraliseBidi(`!${post.community}`)}
        >
          <BidiText text={post.title} />
        </Link>
      </Text>
      <Text id={counts} size="xs" color="muted" className="pb-recent__counts">
        {labels.points(post.score)}{' '}
        <Text size="xs" aria-hidden="true">
          ·
        </Text>{' '}
        {labels.comments(post.comments)}
      </Text>
      {post.thumbnailSrc ? (
        <Image src={post.thumbnailSrc} alt="" loading="lazy" decoding="async" fit="cover" radius="sm" className="pb-recent__thumb" />
      ) : (
        post.covered && <NsfwCoverMark className="pb-recent__thumb" />
      )}
    </div>
  );
}
