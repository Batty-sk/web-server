import { createHash, randomBytes } from 'node:crypto';

import { all, db, one, run } from '../db/client.js';
import { HttpError } from '../http/errors.js';

/**
 * Friends: two people who can see the templates each other shares with Friends.
 *
 * A friendship starts from an invitation link. Each link is single-use, lasts a
 * week, and can be revoked; the token itself is never stored, only its hash.
 * Friendships are mutual and kept as one row per pair, smaller id first.
 */

export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const MAX_OPEN_INVITES = 10;

const now = () => new Date().toISOString();
const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

/** The canonical order a pair is stored in. */
export const pair = (a: string, b: string): [string, string] => (a < b ? [a, b] : [b, a]);

const memberName = (name: string | null) => name?.trim() || 'A Squircle Labs member';

/* --------------------------------------------------------------------------
   Friendships
   -------------------------------------------------------------------------- */

export const areFriends = async (a: string | null | undefined, b: string | null | undefined) => {
  if (!a || !b || a === b) return false;
  const [low, high] = pair(a, b);
  return Boolean(await one('SELECT 1 AS yes FROM friendships WHERE user_low = ? AND user_high = ?', [low, high]));
};

export interface Friend {
  id: string;
  name: string;
  avatarUrl: string | null;
  since: string;
}

/** Names and pictures only: friends never see each other's email address. */
export const listFriends = async (userId: string): Promise<Friend[]> =>
  (
    await all<{ id: string; name: string | null; avatar_url: string | null; created_at: string }>(
      `SELECT u.id, u.name, u.avatar_url, f.created_at
       FROM friendships f
       JOIN users u ON u.id = CASE WHEN f.user_low = ? THEN f.user_high ELSE f.user_low END
       WHERE f.user_low = ? OR f.user_high = ?
       ORDER BY u.name COLLATE NOCASE, f.created_at`,
      [userId, userId, userId],
    )
  ).map((r) => ({ id: r.id, name: memberName(r.name), avatarUrl: r.avatar_url, since: r.created_at }));

/** Ends the friendship for both people at once. Their shared templates disappear on the next request. */
export const removeFriend = async (userId: string, friendId: string) => {
  const [low, high] = pair(userId, friendId);
  const result = await run('DELETE FROM friendships WHERE user_low = ? AND user_high = ?', [low, high]);
  if (!result.rowsAffected) throw new HttpError(404, 'You’re not friends with that person.');
};

/** For account deletion: friendships and invitations go with the account. */
export const deleteFriendsOf = async (userId: string) => {
  await run('DELETE FROM friendships WHERE user_low = ? OR user_high = ?', [userId, userId]);
  await run('DELETE FROM friend_invites WHERE inviter_id = ?', [userId]);
};

/* --------------------------------------------------------------------------
   Invitations
   -------------------------------------------------------------------------- */

export interface Invite {
  id: string;
  createdAt: string;
  expiresAt: string;
}

interface InviteRow {
  id: string;
  inviter_id: string;
  created_at: string;
  expires_at: string;
  accepted_at: string | null;
  accepted_by: string | null;
  revoked_at: string | null;
}

const OPEN = 'accepted_at IS NULL AND revoked_at IS NULL AND expires_at > ?';

export const listOpenInvites = async (inviterId: string): Promise<Invite[]> =>
  (
    await all<InviteRow>(`SELECT * FROM friend_invites WHERE inviter_id = ? AND ${OPEN} ORDER BY created_at DESC`, [
      inviterId,
      now(),
    ])
  ).map((r) => ({ id: r.id, createdAt: r.created_at, expiresAt: r.expires_at }));

/** The token is returned once, here, and never again. */
export const createInvite = async (inviterId: string): Promise<{ invite: Invite; token: string }> => {
  const stamp = now();
  const open = await one<{ count: number }>(`SELECT COUNT(*) AS count FROM friend_invites WHERE inviter_id = ? AND ${OPEN}`, [
    inviterId,
    stamp,
  ]);
  if (Number(open?.count ?? 0) >= MAX_OPEN_INVITES) {
    throw new HttpError(409, `You have ${MAX_OPEN_INVITES} invitations waiting. Cancel one to make another.`);
  }

  const token = randomBytes(32).toString('base64url');
  const invite = {
    id: randomBytes(9).toString('base64url'),
    createdAt: stamp,
    expiresAt: new Date(Date.parse(stamp) + INVITE_TTL_MS).toISOString(),
  };
  await run('INSERT INTO friend_invites (id, inviter_id, token_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?)', [
    invite.id,
    inviterId,
    hash(token),
    invite.createdAt,
    invite.expiresAt,
  ]);
  return { invite, token };
};

export const revokeInvite = async (inviterId: string, id: string) => {
  const result = await run(`UPDATE friend_invites SET revoked_at = ? WHERE id = ? AND inviter_id = ? AND ${OPEN}`, [
    now(),
    id,
    inviterId,
    now(),
  ]);
  if (!result.rowsAffected) throw new HttpError(404, 'That invitation has already been used, cancelled or has expired.');
};

const findInvite = async (token: unknown) =>
  typeof token === 'string' && TOKEN.test(token)
    ? one<InviteRow>('SELECT * FROM friend_invites WHERE token_hash = ?', [hash(token)])
    : undefined;

export type InviteState = 'valid' | 'own' | 'friends' | 'used' | 'revoked' | 'expired';

const stateOf = async (invite: InviteRow, viewerId: string): Promise<InviteState> => {
  if (invite.inviter_id === viewerId) return 'own';
  if (await areFriends(invite.inviter_id, viewerId)) return 'friends';
  if (invite.revoked_at) return 'revoked';
  if (invite.accepted_at) return 'used';
  if (invite.expires_at <= now()) return 'expired';
  return 'valid';
};

const NOT_FOUND = 'This invitation link isn’t valid. Ask your friend to send a new one.';

const STATE_ERRORS: Partial<Record<InviteState, [number, string]>> = {
  own: [422, 'This is your own invitation. Send it to a friend.'],
  friends: [409, 'You’re already friends.'],
  revoked: [410, 'This invitation was cancelled. Ask your friend to send a new one.'],
  used: [410, 'This invitation has already been used. Ask your friend to send a new one.'],
  expired: [410, 'This invitation has expired. Ask your friend to send a new one.'],
};

/**
 * What the invitation page shows before accepting. The inviter's name and
 * picture are only revealed to a signed-in person holding a link that works
 * for them, never their email.
 */
export const inspectInvite = async (token: unknown, viewerId: string) => {
  const invite = await findInvite(token);
  if (!invite) throw new HttpError(404, NOT_FOUND);
  const state = await stateOf(invite, viewerId);
  if (state !== 'valid' && state !== 'friends' && state !== 'own') return { state, inviter: null };
  const inviter = await one<{ name: string | null; avatar_url: string | null }>('SELECT name, avatar_url FROM users WHERE id = ?', [
    invite.inviter_id,
  ]);
  if (!inviter) throw new HttpError(404, NOT_FOUND);
  return { state, inviter: { name: memberName(inviter.name), avatarUrl: inviter.avatar_url } };
};

/**
 * Claims the link and makes the friendship in one transaction: two people
 * opening the same link at once can't both use it.
 */
export const acceptInvite = async (token: unknown, viewerId: string): Promise<Friend> => {
  const invite = await findInvite(token);
  if (!invite) throw new HttpError(404, NOT_FOUND);
  const state = await stateOf(invite, viewerId);
  const refusal = STATE_ERRORS[state];
  if (refusal) throw new HttpError(refusal[0], refusal[1]);

  const stamp = now();
  const [low, high] = pair(invite.inviter_id, viewerId);
  const [claim] = await db.batch(
    [
      {
        sql: `UPDATE friend_invites SET accepted_at = ?, accepted_by = ? WHERE id = ? AND ${OPEN}`,
        args: [stamp, viewerId, invite.id, stamp],
      },
      {
        sql: `INSERT OR IGNORE INTO friendships (user_low, user_high, created_at)
              SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM friend_invites WHERE id = ? AND accepted_by = ? AND accepted_at = ?)`,
        args: [low, high, stamp, invite.id, viewerId, stamp],
      },
    ],
    'write',
  );
  if (!claim?.rowsAffected) {
    const [status, message] = STATE_ERRORS[await stateOf((await findInvite(token))!, viewerId)] ?? STATE_ERRORS.used!;
    throw new HttpError(status, message);
  }

  return (await listFriends(viewerId)).find((f) => f.id === invite.inviter_id)!;
};
