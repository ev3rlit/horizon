import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { saveFrame, loadFrame, hasFrame, sequence, exportVideo } from './gpu-export.mjs'
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'scan-delivery-'))
  t.after(() => rmSync(root, { force: true, recursive: true }))
  const options = { diagnostic: true, api: 'webgpu', shot: 'structure', width: 12, height: 8, spp: 256 }
  const metadata = (frame) => ({
    ...options,
    frame,
    time: frame / 24,
    sourceKey: 'source',
    viewKey: 'view' + frame,
    key: 'sample' + frame,
  })
  const pixels = options.width * options.height
  const packet = {
    emission: new Float32Array(pixels * 3).fill(1),
    direct: new Float32Array(pixels * 3).fill(2),
    indirect: new Float32Array(pixels * 3).fill(3),
    counts: new Uint32Array(pixels).fill(options.spp),
    restored: new Float32Array(pixels * 3).fill(6),
    rgb: new Uint8Array(pixels * 3).fill(42),
  }
  return { root, options, metadata, packet }
}
test('single-shutter records commit atomically, tolerate duplicate saves and validate path counts', async (t) => {
  const { root, options, metadata, packet } = fixture(t)
  const m = metadata(0)
  await assert.rejects(saveFrame(root, { ...m, diagnostic: false }, packet), /Full native sensor/)
  assert.equal(await loadFrame(root, m), null)
  await assert.rejects(saveFrame(root, { ...m, time: 0.2 }, packet), /shutter/)
  await assert.rejects(saveFrame(root, { ...m, shot: '../x' }, packet), /unknown shot/)
  await assert.rejects(
    saveFrame(root, m, { ...packet, counts: packet.counts.map((n) => n - 1) }),
    /path count/,
  )
  await assert.rejects(
    saveFrame(root, m, { ...packet, direct: packet.direct.map(() => NaN) }),
    /Non-finite/,
  )
  let checks = 0
  await assert.rejects(saveFrame(root, m, packet, { authorize: () => ++checks < 4 }), /expired/)
  assert.equal(await hasFrame(root, m), false)
  await assert.rejects(saveFrame(root, { ...m, rgb: 'bad' }, packet), /display digest mismatch/)
  const saved = await saveFrame(root, m, packet)
  assert.equal(saved.reused, false)
  assert(await hasFrame(root, m))
  for (const field of ['key', 'sourceKey', 'viewKey', 'seed', 'exposure', 'deliveryKey'])
    await assert.rejects(hasFrame(root, { ...m, [field]: 'changed' }), /frame conflict/)
  assert((await saveFrame(root, m, packet)).reused)
  assert.deepEqual((await loadFrame(root, m)).packet, packet)
  await assert.rejects(loadFrame(root, { ...m, viewKey: 'another' }), /conflict/)
  await assert.rejects(
    saveFrame(root, m, { ...packet, rgb: packet.rgb.map(() => 3) }),
    /different pixels/,
  )
  const { path, completed, missing, bytesExpected } = await sequence(root, options)
  assert.deepEqual(completed, [0])
  assert.equal(missing.length, 287)
  assert.equal(bytesExpected, 55 * options.width * options.height * 288)
  assert.deepEqual(readdirSync(path), ['0000'])
  await assert.rejects(exportVideo(root, options), /Missing 287/)
  writeFileSync(
    join(saved.path, 'rgb.bin'),
    packet.rgb.map(() => 0),
  )
  await assert.rejects(hasFrame(root, m), /corrupt GPU frame/)
  await assert.rejects(loadFrame(root, m), /corrupt GPU frame/)
  writeFileSync(join(saved.path, 'counts.bin'), 'x')
  await assert.rejects(hasFrame(root, m), /incomplete counts/)
})
test('a synthetic 288-frame movie uses the cinematic adapter and decodes to the exact RGB and PCM', async (t) => {
  const { root, options, metadata, packet } = fixture(t)
  for (let i = 0; i < 288; i++) {
    packet.rgb.fill(i & 255)
    packet.rgb[0] = i >> 8
    await saveFrame(root, metadata(i), packet)
  }
  const output = await exportVideo(root, options)
  assert.equal(output.matched, 288)
  assert.equal(output.pcmBytes, 288 * 8000)
  assert.equal(output.paths, options.width * options.height * 288 * 256)
  const second = await exportVideo(root, options)
  assert.equal(second.sha256, output.sha256)
})

test('the bounded production host continues only after a verified forward checkpoint', async (t) => {
  const { root } = fixture(t)
  const { produce } = await import('../../../packages/rendering/tools/offline/trace-sequence.mjs')
  const mock = { paused: true, spp: 256, key: 'v', reusedPaths: 0, committedPaths: 500 }
  const run = (slices, call) => produce(root, 'desert', 'webgpu', { first: 184, end: 185, slices }, call)
  assert.equal((await run(1, () => mock)).frame, 184)
  await assert.rejects(
    run(2, () => mock),
    /No forward/,
  )
  await assert.rejects(
    run(1, () => undefined),
    /no committed/,
  )
  await assert.rejects(
    run(1, () => {
      throw Error('timeout')
    }),
    /timeout/,
  )
})
