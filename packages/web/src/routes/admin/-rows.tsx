import { Text } from '@peblish/ui/components/text';
import { Fragment, useId, type ReactNode } from 'react';

// The staff lists as two-line rows (Andrew's pick A, 2026-11-25): Invites, Bans, the report queue, Peers and
// Media's Failed and Blocked hashes. Each item is a list item named by its first line: the item's name with its
// status at the line's end, then one muted line of details, then whatever the item holds below (a reason, a
// disclosure, the queue's forms), and its action at the row's end, or under the rest (`stacked`). Hairlines
// between items, no boxes. A long name or detail ends in an ellipsis on screen but stays whole in the markup, so
// a screen reader and a keyboard user meet all of it, and `full` gives a pointer the whole value on hover.

/** The list, named like the table it replaces. */
export function AdminRows({
  label,
  className,
  testId,
  children,
}: {
  label: string;
  className?: string;
  testId?: string;
  children: ReactNode;
}) {
  return (
    <ul className={['adm-rows', className].filter(Boolean).join(' ')} aria-label={label} data-testid={testId}>
      {children}
    </ul>
  );
}

/** A handle or code in a row, whole on hover where its line cuts it short (its text stays whole in the markup). */
export function Whole({ full, children }: { full: string; children: ReactNode }) {
  return <span title={full}>{children}</span>;
}

export function AdminRow({
  title,
  full,
  status,
  details,
  children,
  end,
  stacked = false,
  testId,
}: {
  /** The item's name: line one. */
  title: ReactNode;
  /** The name as plain text, shown whole on hover where the line cuts it short. */
  full?: string;
  /** Badges at the end of line one (they wrap under the name before the name is squeezed). */
  status?: ReactNode;
  /** Line two: each part kept whole or cut short on its own, a middle dot between them. */
  details?: readonly ReactNode[];
  /** What the item holds under its two lines. */
  children?: ReactNode;
  /** The item's action, at the row's end. */
  end?: ReactNode;
  /** The action under the rest, across the row's width (the queue's forms). */
  stacked?: boolean;
  testId?: string;
}) {
  const id = useId();
  const parts = details?.filter((part) => part !== null && part !== undefined && part !== false && part !== '') ?? [];
  return (
    <li className="adm-row" data-stacked={stacked || undefined} aria-labelledby={id} data-testid={testId}>
      <div className="adm-row__main">
        <div className="adm-row__first">
          <Text variant="label" className="adm-row__title" id={id} title={full}>
            {title}
          </Text>
          {status && <span className="adm-row__status">{status}</span>}
        </div>
        {parts.length > 0 && (
          <Text as="p" size="sm" color="muted" className="adm-row__details">
            {parts.map((part, index) => (
              <Fragment key={index}>
                {index > 0 && (
                  <Text size="sm" color="muted" className="adm-row__dot" aria-hidden="true">
                    {' · '}
                  </Text>
                )}
                <span className="adm-row__part">{part}</span>
              </Fragment>
            ))}
          </Text>
        )}
        {children}
      </div>
      {end && <div className="adm-row__end">{end}</div>}
    </li>
  );
}
