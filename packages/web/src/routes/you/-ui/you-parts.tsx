import { Avatar } from '@peblish/ui/components/avatar';
import { Handle } from '@peblish/ui/components/handle';
import type { IconProps } from '@peblish/ui/components/icons';
import { Link } from '@peblish/ui/components/link';
import { Text } from '@peblish/ui/components/text';
import { useId, type ComponentType, type ReactNode } from 'react';

/** One row of the You page: a page of the account or the site, with its glyph. */
export type YouLink = { href: string; label: string; icon: ComponentType<IconProps> };

/** The viewer's avatar (its initial, the server's: ShellData.initial), name and handle at the top of the You page. */
export function YouIdentity({ name, initial, handle }: { name: string; initial: string; handle: string }) {
  return (
    <div className="you-id">
      {/* Decorative: the heading names the person. */}
      <Avatar.Root size="lg" aria-hidden="true">
        <Avatar.Fallback>{initial}</Avatar.Fallback>
      </Avatar.Root>
      <div className="you-id__text">
        <Text as="h1" variant="title" size="sm" className="you-id__name">
          {name}
        </Text>
        <Text as="p" variant="mono" size="sm" color="muted" className="you-id__handle">
          <Handle prefix="@" handle={handle} />
        </Text>
      </div>
    </div>
  );
}

/** A titled part of the You page under its h2; `nav` makes it a navigation landmark the heading names. */
function Part({ title, nav = false, children }: { title: string; nav?: boolean; children: ReactNode }) {
  const id = useId();
  const Tag = nav ? 'nav' : 'div';
  return (
    <Tag className="you-part" aria-labelledby={nav ? id : undefined}>
      <Text as="h2" id={id} variant="label" size="sm" color="muted" className="you-part__title">
        {title}
      </Text>
      {children}
    </Tag>
  );
}

/**
 * A list of pages as rows of plain links (Commons' You tab): each a 44px target with its glyph, so the
 * list works with scripts off. A navigation named by its heading.
 */
export function YouLinks({ title, links }: { title: string; links: readonly YouLink[] }) {
  return (
    <Part title={title} nav>
      <ul className="you-links">
        {links.map(({ href, label, icon: Icon }) => (
          <li key={href}>
            <Link className="you-link pb-link-quiet" href={href}>
              <Icon className="you-link__icon" />
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </Part>
  );
}
