import { Separator } from '@peblish/ui/components/separator';
import { Text } from '@peblish/ui/components/text';
import { Hidden } from './form.tsx';
import googleG from './google-g.png?url&no-inline';

/**
 * Google's sign-in button, drawn to Google's branding guidelines rather than as a Mux variant: Google's
 * own colours, the pill, and its unchanged G (`google-g.png`, Google's g-logo.png). A submit button: the
 * page around it supplies the form that posts. `large` fills its column at 40px (44px on a phone, scaled
 * whole); `medium` is Google's 32px size, as wide as its label, for a settings row (`.gsi-button`, auth.css).
 */
export function GoogleButton({ label, size = 'large', disabled }: { label: string; size?: 'large' | 'medium'; disabled?: boolean }) {
  return (
    <button type="submit" className={size === 'medium' ? 'gsi-button gsi-button--medium' : 'gsi-button'} disabled={disabled}>
      <img className="gsi-button__g" src={googleG} alt="" width={20} height={20} />
      <span className="gsi-button__label">{label}</span>
    </button>
  );
}

/**
 * Continue with Google at the top of sign in and sign up: a plain form posting to /auth/google, which
 * answers with Google's address (no script of Google's is ever loaded), carrying where to go once signed in
 * and the invite a sign-up came with. Then the or rule before the page's own form.
 */
export function GoogleDoor({ label, or, redirect, invite }: { label: string; or: string; redirect?: string; invite?: string }) {
  return (
    <>
      <form method="post" action="/auth/google" className="auth-google">
        {redirect && <Hidden name="redirect" value={redirect} />}
        {invite && <Hidden name="invite" value={invite} />}
        <GoogleButton label={label} />
      </form>
      <div className="auth-or">
        <Separator />
        <Text size="sm" color="muted">
          {or}
        </Text>
        <Separator />
      </div>
    </>
  );
}
