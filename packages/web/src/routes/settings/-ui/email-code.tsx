import type { ActionCodeAction } from '@peblish/core/identity/action-code';
import { Button } from '@peblish/ui/components/button';
import { useTranslate } from '../../../i18n/use-translate.ts';
import { CodeField, Hidden } from '../../auth/-ui/form.tsx';

// What a member without a password types where others type their password (deleting the account,
// two-factor on or off, adding a password, linking Google): a code core mails on request
// (identity/action-code.ts). Send a code posts its own small form (SendCodeForm), reached with the
// button's `form` attribute, so the button can sit beside the code field's label yet never be the form's
// default button (Enter in a field still sends the form it is in) nor meet its required fields.
// The page answers with ?sent=<action>, which turns the hint into "Sent to".

const sendFormId = (action: ActionCodeAction) => `send-${action}`;

/** The code field of a form confirmed by an emailed code, with its Send a code button. `sent`: a code went out for this form. */
export function EmailCodeField({ action, email, sent }: { action: ActionCodeAction; email: string; sent: boolean }) {
  const { t } = useTranslate();
  return (
    <CodeField
      label={t('settings', 'code.label')}
      required
      hint={sent ? t('settings', 'code.sent', { email }) : t('settings', 'code.willSend', { email })}
      aside={
        <Button type="submit" form={sendFormId(action)} name="intent" value="send-code" variant="neutral" size="sm">
          {sent ? t('settings', 'code.sendAgain') : t('settings', 'code.send')}
        </Button>
      }
    />
  );
}

/** The form EmailCodeField's button posts: render it outside the form the field is in (forms do not nest). */
export function SendCodeForm({ action, page }: { action: ActionCodeAction; page: string }) {
  return (
    <form id={sendFormId(action)} method="post" action={page} hidden>
      <Hidden name="for" value={action} />
    </form>
  );
}
