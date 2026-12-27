import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { decodeEnvironment, environmentResponse } from '../rally/environment'

test('HTTP gzip and opaque archive delivery resolve to the same pinned environment', async () => {
  const archive = readFileSync(new URL('../rally/lighting/studio.rgba16f.gz', import.meta.url))
  const raw = gunzipSync(archive)
  const headers = { 'content-encoding': 'gzip' }
  const a = await environmentResponse('studio', new Response(archive))
  const b = await environmentResponse('studio', new Response(raw, { headers }))
  assert.deepEqual(b.key, a.key)
  assert.equal(b.rotation, a.rotation)
  assert.equal(b.digest, a.digest)
  assert.deepEqual(b.pixels, a.pixels)
  await assert.rejects(decodeEnvironment('studio', raw), /light source/)
  await assert.rejects(environmentResponse('studio', new Response(raw)), /light source/)
  raw[120] ^= 1
  await assert.rejects(environmentResponse('studio', new Response(raw, { headers })), /radiance/)
  archive[174] ^= 1
  await assert.rejects(environmentResponse('studio', new Response(archive, { headers })), /light source/)
  await assert.rejects(environmentResponse('studio', new Response(null, { status: 404 })), /Missing/)
})
