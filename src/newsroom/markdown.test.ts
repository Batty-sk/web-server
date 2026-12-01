import assert from 'node:assert/strict';
import { test } from 'node:test';
import { plainText, renderMarkdown } from './markdown.js';

const options = { base: '../../', mediaBase: 'https://api.example/newsroom/media/' };

test('a carousel turns its image lines into slides, in order', () => {
  const html = renderMarkdown(
    [
      'Before.',
      '',
      ':::carousel',
      '![First](assets/newsroom/a.webp "The *first* one")',
      '',
      '![Second](assets/newsroom/b.png)',
      ':::',
      '',
      'After.',
    ].join('\n'),
    options,
  );
  assert.match(html, /^<p>Before\.<\/p>\n<div class="nr-carousel"/);
  assert.match(html, /aria-label="Gallery, 2 images"/);
  assert.match(html, /aria-label="1 of 2"><img src="https:\/\/api\.example\/newsroom\/media\/a\.webp" alt="First"/);
  assert.match(html, /<figcaption>The <em>first<\/em> one<\/figcaption>/);
  assert.match(html, /aria-label="2 of 2"><img src="https:\/\/api\.example\/newsroom\/media\/b\.png" alt="Second"[^>]*><\/figure>/);
  assert.match(html, /<\/div><\/div>\n<p>After\.<\/p>$/);
});

test('a carousel ignores anything that is not a picture, and ends with the story', () => {
  const html = renderMarkdown(':::carousel\n![A](assets/newsroom/a.webp)\nstray <b>text</b>\n![B](javascript:alert(1))\n![C](assets/newsroom/c.webp)', options);
  assert.equal((html.match(/nr-carousel__slide/g) ?? []).length, 2);
  assert.doesNotMatch(html, /stray|javascript|<b>/);
});

test('a carousel of one picture is just a picture, and an empty one is nothing', () => {
  assert.match(renderMarkdown(':::carousel\n![A](assets/newsroom/a.webp)\n:::', options), /^<figure class="nr-figure">/);
  assert.equal(renderMarkdown(':::carousel\n:::', options), '');
});

test('descriptions leave out carousel fences', () => {
  assert.equal(plainText('Intro\n\n:::carousel\n![A](assets/newsroom/a.webp)\n:::\n\nEnd'), 'Intro End');
});
