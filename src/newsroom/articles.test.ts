import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

// A throwaway database, set before anything reads the configuration.
const file = path.join(tmpdir(), `articles-test-${randomUUID()}.db`);
process.env.DATABASE_URL = `file:${file}`;

const { migrate } = await import('../db/schema.js');
const articles = await import('./articles.js');
const { presentStory } = await import('./public.js');

before(migrate);
after(() => rmSync(file, { force: true }));

test('an Our Thinking story saves, publishes and carries its label', async () => {
  const draft = await articles.createArticle({ title: 'Why pages have corners', summary: 'A short essay.', body: 'Words.', category: 'our-thinking' }, null);
  assert.equal(draft.category, 'our-thinking');

  await articles.publishArticle(draft.id, null);
  const story = presentStory((await articles.getPublishedBySlug('why-pages-have-corners'))!);
  assert.equal(story.category, 'our-thinking');
  assert.equal(story.categoryLabel, 'Our Thinking');
});

test('a story without a category is still an Update', async () => {
  assert.equal((await articles.createArticle({ title: 'Untold' }, null)).category, 'update');
});
