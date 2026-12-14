// The Admins tab's refusals, as its POST names them in ?error= and the page says them (i18n admins.json,
// `error.<code>`). Anything else core answers shows as `generic`. Shared by the page and its POST, so the
// browser bundle never pulls in the server side.

export const adminsErrors = [
  'admin.code_invalid',
  'admin.code_locked',
  'admin.last',
  'admin.already',
  'admin.not_admin',
  'admin.not_local',
  'admin.target_two_factor_off',
  'admin.target_email_unverified',
  'admin.busy',
  'target.site_banned',
  'target.not_found',
  'target.deleted',
  'form.invalid',
  'rate.limited',
  'generic',
] as const;
export type AdminsError = (typeof adminsErrors)[number];

export const asAdminsError = (code: string): AdminsError => adminsErrors.find((known) => known === code) ?? 'generic';
