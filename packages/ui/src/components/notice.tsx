import { Banner } from '@muxui/react';
import type { ComponentType, HTMLAttributes, ReactNode } from 'react';
import { AlertIcon, CircleAlertIcon, CircleCheckIcon, InfoIcon } from './icons.tsx';

export type NoticeTone = 'neutral' | 'success' | 'warning' | 'danger';

export interface NoticeProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title' | 'role' | 'children'> {
  tone?: NoticeTone;
  /**
   * `alert` for an error or warning that must be heard now, `status` for a result such as "Saved".
   * Leave it unset for a notice that is part of the page from the start.
   */
  role?: 'alert' | 'status';
  /** A short title on its own line above the body. */
  title?: ReactNode;
  /** The body: a sentence or two, inline content, or paragraphs and a list. */
  children?: ReactNode;
  /** Links, buttons or a small form (from the facade) shown under the body. */
  action?: ReactNode;
}

/** Each tone's icon, so a tone is never told by colour alone. */
const icons: Record<NoticeTone, ComponentType> = {
  neutral: InfoIcon,
  success: CircleCheckIcon,
  warning: AlertIcon,
  danger: CircleAlertIcon,
};

/** A page notice: Mux UI's inline Banner, an outlined block in its tone inside the content beside what it is about. */
export function Notice({ tone = 'neutral', role, title, children, action, ...rest }: NoticeProps) {
  const Icon = icons[tone];
  return (
    <Banner {...rest} placement="inline" tone={tone} role={role} title={title} icon={<Icon />} actions={action}>
      {children}
    </Banner>
  );
}
