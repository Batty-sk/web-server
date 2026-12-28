/**
 * Asks GitHub Actions to rebuild the website, so a published, changed or
 * removed story reaches its static page. Edits that land close together share
 * one build. Failing to ask never fails the edit: the site also rebuilds every
 * six hours on its own.
 */
import { SITE_REBUILD } from '../config.js';

const DEBOUNCE_MS = 10_000;

let timer: NodeJS.Timeout | undefined;
const reasons = new Set<string>();

const dispatch = async () => {
  if (!SITE_REBUILD) return;
  const reason = [...reasons].join(', ');
  reasons.clear();

  try {
    const response = await fetch(`https://api.github.com/repos/${SITE_REBUILD.repo}/dispatches`, {
      method: 'POST',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${SITE_REBUILD.token}`,
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'squircle-server',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ event_type: 'newsroom-updated', client_payload: { reason } }),
    });
    if (!response.ok) {
      console.error(`Site rebuild not requested: GitHub answered ${response.status} ${await response.text()}`);
    }
  } catch (error) {
    console.error('Site rebuild not requested:', error);
  }
};

let warned = false;

export const requestSiteRebuild = (reason: string) => {
  if (!SITE_REBUILD) {
    if (!warned) console.warn('GITHUB_DISPATCH_TOKEN or GITHUB_SITE_REPO is not set; the site rebuilds on its schedule only.');
    warned = true;
    return;
  }
  reasons.add(reason);
  clearTimeout(timer);
  timer = setTimeout(() => void dispatch(), DEBOUNCE_MS);
};
