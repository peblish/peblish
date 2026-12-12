import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { db } from '../db/read.ts';
import { authSession } from '../db/tables/auth.ts';
import { truncateAll } from '../testing/db.ts';
import { seedAccount, seedLocalInstance } from '../testing/seed-a.ts';
import { auth } from './auth.ts';
import { signInWithPassword } from './sign-in.ts';

beforeEach(async () => {
  await truncateAll();
  await seedLocalInstance();
});
afterEach(() => vi.restoreAllMocks());

const browser = { 'user-agent': 'Mozilla/5.0 Firefox/132.0', 'x-forwarded-for': '203.0.113.7' };
const wrong = { ok: false, reason: 'credentials.invalid' };
const limited = { ok: false, reason: 'rate.limited' };
const byPassword = (identifier: string, password: string, ip = '203.0.113.7') =>
  signInWithPassword({ identifier, password, ip, headers: new Headers(browser) });

/** Spies on better-auth's own hasher: how many scrypt runs (hash or verify) the calls in between cost. */
async function scryptRuns() {
  const { password } = await (await auth()).$context;
  const hash = vi.spyOn(password, 'hash');
  const verify = vi.spyOn(password, 'verify');
  return () => {
    const runs = hash.mock.calls.length + verify.mock.calls.length;
    hash.mockClear();
    verify.mockClear();
    return runs;
  };
}

test('password: every refusal costs one scrypt run, whatever address was typed', async () => {
  const mira = await seedAccount('mira');
  await seedAccount('lena');
  for (let i = 0; i < 5; i++) expect(await byPassword('@mira', 'not the password')).toEqual(wrong);
  // Mira's own address, another member's, no one's and one better-auth rejects all answer as a wrong password.
  const runs = await scryptRuns();
  for (const typed of [mira.email, 'lena@example.test', 'nobody@example.test', 'a..b@example.test']) {
    expect(await byPassword(typed, 'not the password')).toEqual(wrong);
    expect(runs()).toBe(1);
  }
});

test("password: past the account's own limit the right password reads as wrong, at a wrong password's cost", async () => {
  const mira = await seedAccount('mira');
  for (let i = 0; i < 5; i++) expect(await byPassword('@mira', 'not the password', `203.0.113.${10 + i}`)).toEqual(wrong);
  const runs = await scryptRuns();
  // better-auth still looks the account up, as for any wrong password.
  const lookedUp = vi.spyOn((await auth()).api, 'signInEmail');
  expect(await byPassword(mira.email, mira.password, '203.0.113.20')).toEqual(wrong);
  expect(runs()).toBe(1);
  expect(lookedUp).toHaveBeenCalledTimes(1);
  expect(await db().select().from(authSession)).toEqual([]);
});

test('password: a success refunds the typed and the account budgets', async () => {
  const mira = await seedAccount('mira');
  for (let i = 0; i < 4; i++) expect(await byPassword('@mira', 'not the password')).toEqual(wrong);
  // Two more in the window, each past both budgets were it not refunded.
  for (let i = 0; i < 2; i++) expect(await byPassword('@mira', mira.password)).toMatchObject({ ok: true, twoFactor: false });
});

test('password: rate.limited counts what was typed from one client address, and the client address', async () => {
  for (let i = 0; i < 5; i++) expect(await byPassword('nobody@example.test', 'not the password')).toEqual(wrong);
  expect(await byPassword('Nobody@example.test ', 'not the password')).toEqual(limited);
  // The same name from another client address is not refused.
  expect(await byPassword('nobody@example.test', 'not the password', '203.0.113.8')).toEqual(wrong);
  // A client address gets ten tries, whatever was typed.
  for (let i = 0; i < 10; i++) expect(await byPassword(`@ghost${i}`, 'not the password', '203.0.113.9')).toEqual(wrong);
  expect(await byPassword('@ghost10', 'not the password', '203.0.113.9')).toEqual(limited);
});
