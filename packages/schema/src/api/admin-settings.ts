import { type } from 'arktype';
import { bannerIcons, bannerTones } from '../banner.ts';
import { siteSettings, type SiteSettingKey } from '../site-settings.ts';

// /api/v1/admin/settings: every site setting, its default, and a change to any of them. The
// values are the settings contract's own shapes, except the banner's link targets, whose
// contract check is a predicate that does not export: here a pattern, and core checks the rest.

const ApiBannerAction = type({ '+': 'reject', label: '1 <= string <= 16', href: type(/^\/(?![/\\])[^\s\\]*$/) });

const ApiBanner = type({
  '+': 'reject',
  enabled: 'boolean',
  /** The server raises it on every save, whatever is sent. */
  revision: 'number.integer >= 0',
  title: 'string <= 32',
  message: 'string <= 140',
  icon: type.enumerated(...bannerIcons),
  tone: type.enumerated(...bannerTones),
  /** Used when `tone` is 'custom', which needs enough contrast in both colour schemes. */
  colour: /^#[0-9a-fA-F]{6}$/,
  emphasis: "'subtle' | 'solid'",
  align: "'start' | 'center'",
  dismissible: 'boolean',
  primary: ApiBannerAction.or('null'),
  link: ApiBannerAction.or('null'),
});

const shapes = {
  'registration.enabled': siteSettings['registration.enabled'].schema,
  'remote_media.enabled': siteSettings['remote_media.enabled'].schema,
  'inbox.enabled': siteSettings['inbox.enabled'].schema,
  'uploads.enabled': siteSettings['uploads.enabled'].schema,
  'communities.member_create': siteSettings['communities.member_create'].schema,
  'registration.cap': siteSettings['registration.cap'].schema,
  'posting.per_hour': siteSettings['posting.per_hour'].schema,
  'posting.wait_minutes': siteSettings['posting.wait_minutes'].schema,
  'modlog.trusted_instances': siteSettings['modlog.trusted_instances'].schema,
  'site.name': siteSettings['site.name'].schema,
  'site.description': siteSettings['site.description'].schema,
  'operator.name': siteSettings['operator.name'].schema,
  'operator.address': siteSettings['operator.address'].schema,
  'operator.jurisdiction': siteSettings['operator.jurisdiction'].schema,
  'contact.email': siteSettings['contact.email'].schema,
  'posting.enabled': siteSettings['posting.enabled'].schema,
  'delivery.enabled': siteSettings['delivery.enabled'].schema,
  'remote_nsfw.accepted': siteSettings['remote_nsfw.accepted'].schema,
  'site.brand': siteSettings['site.brand'].schema,
  'site.banner': ApiBanner,
  'api.enabled': siteSettings['api.enabled'].schema,
} satisfies Record<SiteSettingKey, unknown>;

/** Every setting by key. */
export const SettingValues = type({ '+': 'reject', ...shapes });

export const SettingKey = SettingValues.keyof();

export const SiteSettingsView = type({
  values: SettingValues,
  defaults: SettingValues,
  /** Keys whose stored value could not be read; each shows its default. */
  unreadable: SettingKey.array(),
});

/** Any of the settings, each checked against its own shape; the switches are settings like any other. */
export const SettingsPatchBody = SettingValues.partial();
