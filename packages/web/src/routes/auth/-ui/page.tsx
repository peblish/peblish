import type { ReactNode } from 'react';
import { useTranslate } from '../../../i18n/use-translate.ts';
import { PageHeader } from '../../../shell/view-header.tsx';

/**
 * One task on its own page (sign in, sign up, two-factor, reset, verify, an invite), in the Commons
 * frame's centre column: the page's name in the frame's bar (its route sets `staticData: ownHeader`), then
 * the form, flat on the page (the mock's form layout, `auth.css`). `state` names which of a page's outcomes
 * is shown.
 */
export function AuthPage({ title, state, children }: { title: string; state?: string; children: ReactNode }) {
  return (
    <main className="pb-page auth-page auth-body" data-state={state}>
      <PageHeader title={title} />
      {children}
    </main>
  );
}

/**
 * The end of a form: its other ways out at the start ("No account? Sign up"), its submit at the end, over
 * a rule (the mock's `.a-form__actions`). On a phone the two wrap onto their own rows.
 */
export function FormActions({ aside, children }: { aside?: ReactNode; children?: ReactNode }) {
  return (
    <div className="auth-actions">
      {aside && <div className="auth-actions__aside">{aside}</div>}
      {children && <div className="auth-actions__main">{children}</div>}
    </div>
  );
}

/** Day and month, in the request's locale and in UTC, so server and client render the same text. */
export function useDate() {
  const { locale } = useTranslate();
  const format = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  return (iso: string) => format.format(new Date(iso));
}
