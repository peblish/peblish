/**
 * A name for a seeded local community that Create post's picker must list. The picker lists the first 200 local
 * communities by name (packages/web/src/routes/submit/-picker.ts), and a lane database keeps every earlier run's and
 * every other seed's, so the name starts with a key that falls as time passes: seven base-36 characters, a digit
 * first, so this run's sort ahead of every name a letter starts and of every earlier run's. A local name is at most
 * 50 characters, which leaves `base` and `suffix` 42.
 */
export const pickerName = (base: string, suffix: string) =>
  `${(10 * 36 ** 6 - Math.floor(Date.now() / 1000)).toString(36)}${base}_${suffix}`;
