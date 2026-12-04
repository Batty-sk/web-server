import assert from 'node:assert/strict';
import { test } from 'node:test';

import { canAccess, moderationOf, visibilityOf } from './access.js';

const owner = 'owner';
const t = (status: 'draft' | 'in_review' | 'published' | 'declined', audience: 'personal' | 'friends') => ({ ownerId: owner, status, audience });

test('owners always see their own templates', () => {
  for (const status of ['draft', 'in_review', 'published', 'declined'] as const) {
    assert.equal(canAccess(t(status, 'personal'), owner), true);
  }
});

test('personal templates are for their owner only, friend or not', () => {
  assert.equal(canAccess(t('draft', 'personal'), 'friend', true), false);
  assert.equal(canAccess(t('draft', 'personal'), null), false);
});

test('friends templates need a signed-in friend', () => {
  assert.equal(canAccess(t('draft', 'friends'), 'friend', true), true);
  assert.equal(canAccess(t('draft', 'friends'), 'stranger', false), false);
  assert.equal(canAccess(t('draft', 'friends'), null, true), false);
});

test('only approved public templates reach everyone', () => {
  assert.equal(canAccess(t('published', 'personal'), null), true);
  assert.equal(canAccess(t('in_review', 'personal'), 'stranger'), false);
  assert.equal(canAccess(t('declined', 'personal'), 'stranger'), false);
});

test('asking for Public keeps the audience until approval, and after a decline', () => {
  assert.equal(canAccess(t('in_review', 'personal'), 'friend', true), false);
  assert.equal(canAccess(t('in_review', 'friends'), 'friend', true), true);
  assert.equal(canAccess(t('declined', 'friends'), 'friend', true), true);
  assert.equal(canAccess(t('declined', 'personal'), 'friend', true), false);
});

test('visibility and moderation read from status and audience', () => {
  assert.equal(visibilityOf(t('draft', 'friends')), 'friends');
  assert.equal(visibilityOf(t('in_review', 'personal')), 'public');
  assert.equal(visibilityOf(t('declined', 'friends')), 'friends');
  assert.deepEqual(
    (['draft', 'in_review', 'published', 'declined'] as const).map((status) => moderationOf({ status })),
    ['not_required', 'pending', 'approved', 'rejected'],
  );
});
