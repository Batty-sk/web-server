import assert from 'node:assert/strict';
import { mock, test } from 'node:test';

process.env.GITHUB_DISPATCH_TOKEN = 'test-token';
process.env.GITHUB_SITE_REPO = 'owner/site';

test('edits close together ask GitHub for one rebuild', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchMock = mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(null, { status: 204 });
  });

  const { requestSiteRebuild } = await import('./rebuild.js');
  requestSiteRebuild('published a');
  requestSiteRebuild('updated b');
  assert.equal(calls.length, 0);

  mock.timers.tick(10_000);
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.url, 'https://api.github.com/repos/owner/site/dispatches');
  assert.equal((calls[0]!.init.headers as Record<string, string>).Authorization, 'Bearer test-token');
  assert.deepEqual(JSON.parse(String(calls[0]!.init.body)), {
    event_type: 'newsroom-updated',
    client_payload: { reason: 'published a, updated b' },
  });

  fetchMock.mock.restore();
  mock.timers.reset();
});
