/**
 * Who may see a template. Every read of a template outside its owner's own
 * pages (listings, details, downloads) goes through canAccess, on the server.
 *
 *   status    — the public review: draft (never asked), in_review, published, declined
 *   audience  — who sees it outside the public gallery: personal or friends
 *
 * Asking for Public doesn't widen the audience until the template is approved,
 * so a template waiting for review, or declined, is seen exactly as before.
 */

export type Audience = 'personal' | 'friends';
export type Visibility = 'personal' | 'friends' | 'public';
export type Moderation = 'not_required' | 'pending' | 'approved' | 'rejected';

interface Subject {
  ownerId: string;
  status: 'draft' | 'in_review' | 'published' | 'declined';
  audience: Audience;
}

/** What the owner has chosen: public once they've asked for it, until they take it back. */
export const visibilityOf = (t: Subject): Visibility =>
  t.status === 'in_review' || t.status === 'published' ? 'public' : t.audience;

export const moderationOf = (t: Pick<Subject, 'status'>): Moderation =>
  ({ draft: 'not_required', in_review: 'pending', published: 'approved', declined: 'rejected' } as const)[t.status];

export const canAccess = (t: Subject, viewerId: string | null | undefined, isFriend = false): boolean => {
  if (viewerId && t.ownerId === viewerId) return true;
  if (t.status === 'published') return true;
  if (t.audience === 'friends') return Boolean(viewerId) && isFriend;
  return false;
};
