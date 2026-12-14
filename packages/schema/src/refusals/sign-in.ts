// Owned by lane A: signing in and up without a password (emailed codes and links, Google) and
// the codes that confirm an action for a member without one (core identity/proof.ts,
// identity/google.ts, identity/action-code.ts).
export const refusals = {
  'code.invalid': 'The emailed code does not match the live challenge or action code (it stays live until 5 wrong codes).',
  'code.expired': 'No live code: it expired, was used, took 5 wrong codes, or was asked for in another browser.',
  'link.expired': 'The emailed sign-in link is unknown, used or past its 15 minutes.',
  'signup.expired': 'The proven address waiting for its Finish step is gone (30 minutes, or used).',
  'password.already_set': 'The account already has a password; changing it needs the current one.',
  'google.cancelled': 'The person cancelled at Google, or Google returned an error.',
  'google.failed': 'The Google return could not be checked: state or PKCE mismatch, expired state, or a failed code exchange.',
  'google.unverified': 'Google does not vouch for the email address (email_verified is not true).',
  'google.linked_elsewhere': 'This Google account is already linked to another local account.',
  'google.session_changed': 'The session that started linking Google is not the one that came back.',
};
