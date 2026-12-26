import assert from 'node:assert/strict'
import test from 'node:test'
import { meteredFetch } from './world-hosting/measure/traffic'

test('H4/H5 · count UTF-8 bodies once even when no Content-Length is available', async () => {
  const bytes = { sent: 0, received: 0 }
  const response = JSON.stringify({ name: '구매' })
  const send = meteredFetch(bytes, async () => new Response(response))
  const request = JSON.stringify({ name: '구매자' })
  const reply = await send('http://localhost', { method: 'POST', body: request })
  assert.equal(reply.headers.get('content-length'), null)
  assert.deepEqual(await reply.json(), { name: '구매' })
  assert.deepEqual(bytes, { sent: Buffer.byteLength(request), received: Buffer.byteLength(response) })
  assert.ok(reply.bodyUsed)
})
