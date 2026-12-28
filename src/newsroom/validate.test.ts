import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parseArticleInput, RESERVED_SLUGS } from './validate.js';

const fails = (raw: unknown, field: string) =>
  assert.throws(() => parseArticleInput(raw), (error: { field?: string }) => error.field === field);

test('search fields are tidied like the headline', () => {
  const input = parseArticleInput({ seoTitle: '  Manuscript 2:\n the  big one ', seoDescription: ' Faster.\n\nNicer. ', noindex: true });
  assert.equal(input.seoTitle, 'Manuscript 2: the big one');
  assert.equal(input.seoDescription, 'Faster. Nicer.');
  assert.equal(input.noindex, true);
});

test('search fields have limits', () => {
  fails({ seoTitle: 'x'.repeat(121) }, 'Search title');
  fails({ seoDescription: 'x'.repeat(301) }, 'Search description');
  fails({ noindex: 'yes' }, 'noindex');
});

test('the social image must be one of ours', () => {
  assert.equal(parseArticleInput({ socialImage: 'assets/newsroom/0123456789abcdef.png' }).socialImage, 'assets/newsroom/0123456789abcdef.png');
  assert.equal(parseArticleInput({ socialImage: '' }).socialImage, null);
  fails({ socialImage: 'https://example.com/a.png' }, 'socialImage');
});

test('a story cannot take a URL the Newsroom already uses', () => {
  for (const slug of RESERVED_SLUGS) fails({ slug }, 'slug');
  assert.equal(parseArticleInput({ slug: 'story-time' }).slug, 'story-time');
});

test('categories: the four we have, and nothing else', () => {
  for (const category of ['press-release', 'update', 'feature', 'our-thinking']) {
    assert.equal(parseArticleInput({ category }).category, category);
  }
  // The database no longer checks, so names every object has must fail here.
  for (const category of ['thinking', '', 'toString', 'constructor', 4]) fails({ category }, 'category');
});
