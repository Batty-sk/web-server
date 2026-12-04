import { Router, type Response } from 'express';

import { requireUser } from '../auth/sessions.js';
import { SITE_URL } from '../config.js';
import { requireSiteOrigin } from '../http/cors.js';
import {
  INVITE_TTL_MS,
  MAX_OPEN_INVITES,
  acceptInvite,
  createInvite,
  inspectInvite,
  listFriends,
  listOpenInvites,
  removeFriend,
  revokeInvite,
} from './store.js';

/**
 * /me/friends — the signed-in person's friends and invitations.
 *
 * Tokens travel in request bodies, never in URLs, so they don't end up in
 * logs; the link itself carries the token after a #, which browsers never
 * send to a server.
 */
export const friendsRouter = Router();

friendsRouter.use(requireUser, requireSiteOrigin);

const userId = (res: Response) => res.locals.userId as string;

const inviteUrl = (token: string) => `${SITE_URL}/account/friends/#invite=${token}`;

friendsRouter.get('/', async (_req, res) => {
  const [friends, invites] = await Promise.all([listFriends(userId(res)), listOpenInvites(userId(res))]);
  res.setHeader('Cache-Control', 'private, no-store');
  res.json({ friends, invites, limits: { openInvites: MAX_OPEN_INVITES, inviteDays: INVITE_TTL_MS / 86_400_000 } });
});

friendsRouter.post('/invites', async (_req, res) => {
  const { invite, token } = await createInvite(userId(res));
  res.status(201).json({ invite: { ...invite, url: inviteUrl(token) } });
});

friendsRouter.delete('/invites/:id', async (req, res) => {
  await revokeInvite(userId(res), String(req.params.id));
  res.status(204).end();
});

/** Who sent the link, and whether it can still be used, before anyone accepts. */
friendsRouter.post('/invites/inspect', async (req, res) => {
  res.json(await inspectInvite(req.body?.token, userId(res)));
});

friendsRouter.post('/invites/accept', async (req, res) => {
  res.status(201).json({ friend: await acceptInvite(req.body?.token, userId(res)) });
});

friendsRouter.delete('/:id', async (req, res) => {
  await removeFriend(userId(res), String(req.params.id));
  res.status(204).end();
});
