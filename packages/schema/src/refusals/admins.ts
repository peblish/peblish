// Making and removing site admins (the Admins tab, core admins/). The acting admin's own standing
// is refused with the admin policies' usual reasons (auth.admin_required, admin.two_factor_required).
export const refusals = {
  'admin.not_local': 'Only a person with an account on this instance can be made an admin.',
  'admin.target_email_unverified': 'The person has not verified their email address, so their account could still be claimed by its owner.',
  'admin.target_two_factor_off':
    'The person has two-factor authentication off; admin pages need it, so they cannot be made an admin until it is on.',
  'admin.already': 'The person is already a site admin.',
  'admin.not_admin': 'The person is not a site admin.',
  'admin.last': 'The change would leave no usable admin (role admin with two-factor on).',
  'admin.code_invalid': "The acting admin's authenticator code is missing, wrong or already used.",
  'admin.busy': 'Another change to the admins held their lock past the wait (identity/last-admin.ts lockWait); try again.',
  'admin.code_locked': "The acting admin's second factor is locked after failed sign-in codes.",
};
