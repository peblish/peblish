import type { ActingPrincipal } from '@peblish/schema/authz';
import { customCodeMaxBytes } from '@peblish/schema/custom-code';
import { desc, eq } from 'drizzle-orm';
import { beforeEach, expect, test } from 'vitest';
import { db } from '../db/read.ts';
import { modlog } from '../db/tables/moderation.ts';
import { outbox } from '../db/tables/outbox.ts';
import { readModlogPage } from '../modlog/page.ts';
import { truncateAll } from '../testing/db.ts';
import { seedAccount, seedLocalInstance, seedTwoFactor } from '../testing/seed-a.ts';
import { changeCustomCodeAs, customCodeAdmin, customCodeSet, readCustomCode } from './custom-code.ts';
import { readSettingsChecked } from './read.ts';

// Custom code's storage and its one writer: exact text, the 256 KB limit, who may write, and the public modlog
// row that names the field with its text before and after (which the web page shows to admins only).

let admin: ActingPrincipal;
let member: ActingPrincipal;
beforeEach(async () => {
  await truncateAll();
  await seedLocalInstance();
  const rosa = await seedAccount('rosa', { role: 'admin' });
  await seedTwoFactor(rosa.userId);
  admin = { kind: 'local', actorId: rosa.actorId, siteRole: 'admin' };
  const juno = await seedAccount('juno');
  member = { kind: 'local', actorId: juno.actorId, siteRole: 'user' };
});

const header = '<!-- Tally -->\r\n<link rel="preconnect" href="https://stats.example">\r\n<script defer src="/count.js"></script>\r\n';
const lastRow = async () =>
  (
    await db()
      .select({ action: modlog.action, details: modlog.details, public: modlog.public })
      .from(modlog)
      .orderBy(desc(modlog.createdAt))
      .limit(1)
  )[0];

test('a save stores the text as pasted, CRLF as LF, and logs one public row naming the field, before and after', async () => {
  expect(await customCodeSet()).toBe(false);
  expect(await changeCustomCodeAs(admin, 'header', header)).toEqual({ ok: true, changed: true });
  const stored = header.replaceAll('\r\n', '\n');
  expect(await readCustomCode()).toEqual({ header: stored, footer: '', css: '' });
  expect(await customCodeSet()).toBe(true);
  expect(await lastRow()).toEqual({
    action: 'settings.update',
    public: true,
    details: { changes: { 'custom.header': { before: '', after: stored } } },
  });
  // Public: a signed-out reader's modlog has the row.
  const { entries } = await readModlogPage({}, { viewer: null });
  expect(entries.map(({ action, actorId }) => ({ action, actorId }))).toEqual([{ action: 'settings.update', actorId: admin.actorId }]);
  const [event] = await db().select({ payload: outbox.payload }).from(outbox).where(eq(outbox.type, 'settings.custom_code_changed'));
  expect(event?.payload).toMatchObject({ field: 'header', actorId: admin.actorId });

  // The same text again writes nothing; emptying is a change, and keeps who made it.
  expect(await changeCustomCodeAs(admin, 'header', stored)).toEqual({ ok: true, changed: false });
  expect(await changeCustomCodeAs(admin, 'header', '')).toEqual({ ok: true, changed: true });
  expect((await lastRow())?.details).toEqual({ changes: { 'custom.header': { before: stored, after: '' } } });
  expect(await customCodeSet()).toBe(false);
  const view = await customCodeAdmin(admin);
  expect(view.ok && view.fields.header).toEqual({ value: '', changedBy: 'rosa', changedAt: expect.any(String) });
  expect(view.ok && view.fields.css).toEqual({ value: '', changedBy: null, changedAt: null });
});

test('256 KB of UTF-8 is the limit, counted in bytes', async () => {
  expect(await changeCustomCodeAs(admin, 'css', 'a'.repeat(customCodeMaxBytes))).toEqual({ ok: true, changed: true });
  expect(await changeCustomCodeAs(admin, 'css', 'a'.repeat(customCodeMaxBytes + 1))).toEqual({
    ok: false,
    reason: 'custom_code.too_large',
  });
  expect(await changeCustomCodeAs(admin, 'footer', 'é'.repeat(customCodeMaxBytes / 2 + 1))).toEqual({
    ok: false,
    reason: 'custom_code.too_large',
  });
  expect(await changeCustomCodeAs(admin, 'footer', 'nul\u0000')).toEqual({ ok: false, reason: 'settings.invalid' });
  expect((await readCustomCode()).footer).toBe('');
});

test('only an admin with two-factor on may read or change it, and the refusal says nothing about the text', async () => {
  expect(await changeCustomCodeAs(member, 'footer', 'a'.repeat(customCodeMaxBytes + 1))).toEqual({
    ok: false,
    reason: 'auth.admin_required',
  });
  expect(await customCodeAdmin(member)).toEqual({ ok: false, reason: 'auth.admin_required' });
  const noCode = await seedAccount('noor', { role: 'admin' });
  const unguarded: ActingPrincipal = { kind: 'local', actorId: noCode.actorId, siteRole: 'admin' };
  expect(await changeCustomCodeAs(unguarded, 'footer', '<p>x</p>')).toEqual({ ok: false, reason: 'admin.two_factor_required' });
  expect(await readCustomCode()).toEqual({ header: '', footer: '', css: '' });
});

test('the fields stay off the Settings page and its contract', async () => {
  await changeCustomCodeAs(admin, 'css', 'body { color: red }');
  const { values, unreadable } = await readSettingsChecked();
  expect(Object.keys(values).filter((key) => key.startsWith('custom.'))).toEqual([]);
  expect(unreadable).toEqual([]);
});
