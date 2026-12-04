import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

// A throwaway database, set before anything reads the configuration.
const file = path.join(tmpdir(), `friends-test-${randomUUID()}.db`);
process.env.DATABASE_URL = `file:${file}`;

const { run } = await import('../db/client.js');
const { migrate } = await import('../db/schema.js');
const friends = await import('./store.js');

const user = async (name: string) => {
  const id = randomUUID();
  const stamp = new Date().toISOString();
  await run('INSERT INTO users (id, email, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)', [id, `${id}@example.com`, name, stamp, stamp]);
  return id;
};

const rejects = (promise: Promise<unknown>, status: number) =>
  assert.rejects(promise, (error: { status?: number }) => error.status === status);

before(migrate);
after(() => rmSync(file, { force: true }));

test('an invitation makes two people friends, once', async () => {
  const [maya, sam, lee] = [await user('Maya'), await user('Sam'), await user('Lee')];
  const { token } = await friends.createInvite(maya);

  const look = await friends.inspectInvite(token, sam);
  assert.equal(look.state, 'valid');
  assert.deepEqual(look.inviter, { name: 'Maya', avatarUrl: null });
  assert.equal(JSON.stringify(look).includes('@'), false, 'no email addresses');

  const friend = await friends.acceptInvite(token, sam);
  assert.equal(friend.id, maya);
  assert.equal(await friends.areFriends(maya, sam), true);
  assert.equal(await friends.areFriends(sam, maya), true);

  // Single use: a second person can't use it, and isn't told who sent it.
  assert.deepEqual(await friends.inspectInvite(token, lee), { state: 'used', inviter: null });
  await rejects(friends.acceptInvite(token, lee), 410);
  assert.equal(await friends.areFriends(maya, lee), false);
});

test('no self-invitations, no duplicate friendships', async () => {
  const [maya, sam] = [await user('Maya'), await user('Sam')];
  const first = await friends.createInvite(maya);
  await rejects(friends.acceptInvite(first.token, maya), 422);
  await friends.acceptInvite(first.token, sam);

  const second = await friends.createInvite(sam);
  await rejects(friends.acceptInvite(second.token, maya), 409);
  assert.equal((await friends.listFriends(maya)).length, 1);
});

test('the database refuses the same pair twice, in either order', async () => {
  const [a, b] = [await user('A'), await user('B')];
  const [low, high] = friends.pair(a, b);
  const stamp = new Date().toISOString();
  await run('INSERT INTO friendships (user_low, user_high, created_at) VALUES (?, ?, ?)', [low, high, stamp]);
  await assert.rejects(run('INSERT INTO friendships (user_low, user_high, created_at) VALUES (?, ?, ?)', [low, high, stamp]));
  await assert.rejects(run('INSERT INTO friendships (user_low, user_high, created_at) VALUES (?, ?, ?)', [high, low, stamp]));
});

test('revoked, expired and made-up links don’t work', async () => {
  const [maya, sam] = [await user('Maya'), await user('Sam')];

  const revoked = await friends.createInvite(maya);
  await friends.revokeInvite(maya, revoked.invite.id);
  await rejects(friends.acceptInvite(revoked.token, sam), 410);

  const expired = await friends.createInvite(maya);
  await run('UPDATE friend_invites SET expires_at = ? WHERE id = ?', [new Date(Date.now() - 1000).toISOString(), expired.invite.id]);
  assert.deepEqual(await friends.inspectInvite(expired.token, sam), { state: 'expired', inviter: null });
  await rejects(friends.acceptInvite(expired.token, sam), 410);

  await rejects(friends.acceptInvite('x'.repeat(43), sam), 404);
  await rejects(friends.acceptInvite('not a token', sam), 404);
  assert.equal(await friends.areFriends(maya, sam), false);

  // Only the open one is listed; someone else can't cancel it.
  const open = await friends.createInvite(maya);
  assert.deepEqual((await friends.listOpenInvites(maya)).map((i) => i.id), [open.invite.id]);
  await rejects(friends.revokeInvite(sam, open.invite.id), 404);
});

test('tokens are stored only as hashes', async () => {
  const maya = await user('Maya');
  const { token } = await friends.createInvite(maya);
  const { all } = await import('../db/client.js');
  const rows = await all<Record<string, unknown>>('SELECT * FROM friend_invites WHERE inviter_id = ?', [maya]);
  assert.equal(JSON.stringify(rows).includes(token), false);
});

test('two people racing for one link: exactly one becomes a friend', async () => {
  const [maya, sam, lee] = [await user('Maya'), await user('Sam'), await user('Lee')];
  const { token } = await friends.createInvite(maya);
  const results = await Promise.allSettled([friends.acceptInvite(token, sam), friends.acceptInvite(token, lee)]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal((await friends.listFriends(maya)).length, 1);
});

test('removing a friend ends it for both, and invitations are capped', async () => {
  const [maya, sam] = [await user('Maya'), await user('Sam')];
  await friends.acceptInvite((await friends.createInvite(maya)).token, sam);
  await friends.removeFriend(sam, maya);
  assert.equal(await friends.areFriends(maya, sam), false);
  await rejects(friends.removeFriend(maya, sam), 404);

  for (let i = 0; i < friends.MAX_OPEN_INVITES; i += 1) await friends.createInvite(maya);
  await rejects(friends.createInvite(maya), 409);
});
