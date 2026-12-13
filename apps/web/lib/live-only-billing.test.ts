import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LIVE_BILLING_ENDPOINT, loadLiveBalance } from './billing/live-client.ts';
import { GET, POST } from '../app/api/billing/route.ts';
import { POST as sandboxWebhook } from '../app/api/billing/webhook/route.ts';

test('live wallet failure never requests the retired sandbox endpoint', async () => {
  for (const status of [403, 503]) {
    const calls: unknown[] = [];
    const mock: typeof fetch = async (url) => {
      calls.push(url);
      return Response.json({ error: 'Unavailable' }, { status });
    };
    await assert.rejects(loadLiveBalance(undefined, mock), /Unavailable/);
    assert.deepEqual(calls, [LIVE_BILLING_ENDPOINT]);
  }
});

test('only live wallet responses are accepted', async () => {
  const mock: typeof fetch = async () => Response.json({ mode: 'live', balance: 100 });
  assert.deepEqual(await loadLiveBalance(undefined, mock), { mode: 'live', balance: 100 });
  await assert.rejects(loadLiveBalance(undefined, async () => Response.json({ mode: 'sandbox', balance: 100 })));
});

test('retired sandbox routes cannot create wallets, purchases or fulfill payments', async () => {
  assert.equal(GET().status, 410);
  assert.equal(POST().status, 410);
  assert.equal((await sandboxWebhook()).status, 410);
});
