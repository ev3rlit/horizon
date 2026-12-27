import assert from 'node:assert/strict'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import test from 'node:test'
import { Policy, servePlay } from './proxy.mjs'
import { writeSpec } from './spec.ts'
import { space } from './task.ts'
const grpc = createRequire(new URL('../../../packages/hosting-grpc/package.json', import.meta.url))(
  '@grpc/grpc-js',
)

test('Read-only policy proxy distinguishes absent action, zero, mismatched identity and invalid inputs', async (t) => {
  const bundle = await mkdtemp(join(tmpdir(), 'spellimals-proxy-'))
  t.after(() => rm(bundle, { recursive: true, force: true }))
  writeSpec(bundle)
  await writeFile(join(bundle, 'bundle.id'), 'b'.repeat(64))
  const server = new grpc.Server()
  let calls = 0
  server.addService(Policy.service, {
    recommend({ request }, done) {
      calls++
      const { requestId, task, bundleId, specSha256 } = request
      const id = { requestId, task, bundleId, specSha256 }
      const result = {
        empty: {},
        stale: { action: 0, bundleId: 'wrong' },
        refused: { action: 1 },
        ok: { action: 0 },
      }[requestId]
      done(null, { ...id, ...result })
    },
  })
  const port = await new Promise((res, rej) =>
    server.bindAsync('127.0.0.1:0', grpc.ServerCredentials.createInsecure(), (err, p) =>
      err ? rej(err) : res(p),
    ),
  )
  t.after(() => server.forceShutdown())
  const config = { bundle, spec: bundle, policy: '127.0.0.1:' + port, html: join(bundle, 'spec.json') }
  const host = await servePlay(config)
  t.after(() => host.close())
  const identity = await (await fetch(host.origin + '/learning/model')).json()
  const input = {
    ...identity,
    observation: space.fields.map(() => 0),
    mask: space.seats[0].actions.map((_, i) => i === 0),
  }
  const post = (requestId, more = {}, headers = {}) =>
    fetch(host.origin + '/learning/recommend', {
      method: 'POST',
      body: JSON.stringify({ ...input, requestId, ...more }),
      headers: { 'content-type': 'application/json', ...headers },
    })
  assert.equal((await (await post('ok')).json()).action, 0)
  for (const invalid of ['empty', 'stale', 'refused']) assert.equal((await post(invalid)).status, 502)
  assert.equal((await post('ok', { bundleId: 'wrong' })).status, 409)
  for (const extra of [
    { seed: 47341 },
    { observation: [1] },
    { mask: [] },
    { mask: input.mask.map(() => false) },
  ])
    assert.equal((await post('ok', extra)).status, 400)
  assert.equal((await post('ok', {}, { origin: 'https://unrelated.example' })).status, 403)
  assert.equal(calls, 4)
  await assert.rejects(servePlay({ ...config, policy: 'unrelated.example:9000' }), /Expected/)
})
