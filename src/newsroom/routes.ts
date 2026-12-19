import express, { Router, type Request, type Response } from 'express';

import { API_URL } from '../config.js';
import { requireAdmin } from '../auth/sessions.js';
import { requireSiteOrigin } from '../http/cors.js';
import {
  createArticle,
  deleteArticle,
  getArticle,
  listArticles,
  listPublished,
  publishArticle,
  unpublishArticle,
  updateArticle,
} from './articles.js';
import { renderMarkdown } from './markdown.js';
import { MAX_UPLOAD_BYTES, saveMedia, sendMediaArchive } from './media.js';
import { MEDIA, storyPage, storyUrl } from './public.js';
import { requestSiteRebuild } from './rebuild.js';
import { HttpError, type Article } from './types.js';
import { parseArticleInput } from './validate.js';

const idParam = (req: Request) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) throw new HttpError(404, 'That story no longer exists.');
  return id;
};

const editor = (res: Response) => res.locals.adminId as string;

/** Adds the live URL, so the editor can link straight to the published page. */
const present = (article: Article) => ({
  ...article,
  url: article.status === 'published' ? storyUrl(article.slug) : null,
});

export const newsroomAdmin = Router();

newsroomAdmin.use(requireAdmin, requireSiteOrigin);

newsroomAdmin.get('/articles', async (_req, res) => {
  res.json({ articles: (await listArticles()).map(present) });
});

newsroomAdmin.post('/articles', async (req, res) => {
  const article = await createArticle(parseArticleInput(req.body ?? {}), editor(res));
  res.status(201).json({ article: present(article) });
});

newsroomAdmin.get('/articles/:id', async (req, res) => {
  res.json({ article: present(await getArticle(idParam(req))) });
});

// Saving a published story is publishing it. The JSON API has it at once; its
// static page follows when the website has rebuilt, about a minute later.
newsroomAdmin.patch('/articles/:id', async (req, res) => {
  const article = await updateArticle(idParam(req), parseArticleInput(req.body), editor(res));
  if (article.status === 'published') requestSiteRebuild(`updated ${article.slug}`);
  res.json({ article: present(article) });
});

newsroomAdmin.post('/articles/:id/publish', async (req, res) => {
  const article = await publishArticle(idParam(req), editor(res));
  requestSiteRebuild(`published ${article.slug}`);
  res.json({ article: present(article) });
});

newsroomAdmin.post('/articles/:id/unpublish', async (req, res) => {
  const article = await unpublishArticle(idParam(req), editor(res));
  requestSiteRebuild(`unpublished ${article.slug}`);
  res.json({ article: present(article) });
});

newsroomAdmin.delete('/articles/:id', async (req, res) => {
  const article = await deleteArticle(idParam(req));
  if (article.status === 'published') requestSiteRebuild(`deleted ${article.slug}`);
  res.status(204).end();
});

/** The website's story page reads this for a preview, so drafts look exactly as they will live. */
newsroomAdmin.get('/articles/:id/story', async (req, res) => {
  const article = await getArticle(idParam(req));
  const page = storyPage(article, await listPublished());
  // A draft isn't public yet, so its media downloads through Admin.
  const download = `${API_URL}/admin/newsroom/articles/${article.id}/media.zip`;
  res.setHeader('Cache-Control', 'no-store');
  res.json({ ...page, story: { ...page.story, media: { ...page.story.media, download } }, preview: true });
});

newsroomAdmin.get('/articles/:id/media.zip', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  await sendMediaArchive(res, await getArticle(idParam(req)));
});

newsroomAdmin.post('/render', (req, res) => {
  const body = typeof req.body?.body === 'string' ? req.body.body : '';
  res.json({ html: renderMarkdown(body, MEDIA) });
});

newsroomAdmin.post(
  '/uploads',
  express.raw({ type: ['image/jpeg', 'image/png', 'image/webp', 'image/gif'], limit: MAX_UPLOAD_BYTES }),
  async (req, res) => {
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw new HttpError(415, 'Use a JPEG, PNG, WebP or GIF image.');
    const saved = await saveMedia(req.body);
    res.status(201).json({ ...saved, url: `${API_URL}/media/${saved.path.split('/').pop()}` });
  },
);
