// Owned by lane A: registration, invites and accounts (A01, A03, A05, M20).
export const refusals = {
  'invite.unknown': 'No invite has this code.',
  'invite.expired': 'The invite has passed its expiry.',
  'invite.exhausted': 'The invite has no uses left.',
  'invite.revoked': 'An admin revoked the invite.',
  'registration.capped': 'The beta cap on accounts (site setting registration.cap) is reached.',
  'age.under_16': 'The declared date of birth makes the person younger than 16.',
  /** Also the write policies' age gate (core authz/state.ts: ageDenial): what a sensitive or NSFL post or community holds takes part only from someone who declared 16+. */
  'age.declaration_required':
    'A 16+ declaration is needed: sign-up needs a complete, real date of birth to compute the age from, and a sensitive or NSFL post or community takes no comment, vote, post or edit from a local person who has not declared.',
  'name.invalid': 'A new local name must match [A-Za-z0-9_]{1,50}.',
  'name.reserved': 'The name is reserved for the instance or its staff.',
  'name.taken': 'A local actor already has this name (case-insensitive).',
  'email.invalid': 'The email address is not one mail can be sent to.',
  'email.taken': 'An account already uses this email address.',
  'password.too_short': 'A password needs at least PASSWORD_MIN (12) characters.',
  'password.too_long': 'A password may have at most PASSWORD_MAX (128) characters.',
  'admin.two_factor_required': 'Admin actions need two-factor authentication turned on (A03).',
  /** For a member action that needs two-factor without being an admin one (community.create). */
  'auth.two_factor_required': 'The action needs two-factor authentication turned on for the acting account.',
  /** The account has two-factor on, but this session did not pass it (signed in before it was turned on): signing in again fixes it. */
  'auth.two_factor_sign_in_required': 'The action needs a session that passed two-factor (session_two_factor), as admin authority does.',
  'admin.exists': 'The instance already has a site admin; the bootstrap runs once.',
  /** For the post and comment policies (wave 2): an account cannot post until its email is verified. */
  'auth.email_unverified': 'The acting account has not verified its email address (auth_user.email_verified) yet.',
};
