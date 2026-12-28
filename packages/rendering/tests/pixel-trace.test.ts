import assert from 'node:assert/strict'
import test from 'node:test'
import { inspectPixels } from '../src/host'
import { virtualSample } from '../src/host/pixel'
import { setup, run } from './host-kit'

const execution = { resolution: 'native', mode: 'auto', trace: 'detail' } as const
test('a paused pixel trace reads each attachment once and follows producers back to the declaration', async () => {
  const kit = setup({ execution })
  try {
    const v = await kit.view({ retain: true })
    await assert.rejects(inspectPixels(v, [[0, 0]]), /detail/)
    run(v, 2)
    const read = v.capture.bind(v)
    let n = 0
    v.capture = async (id) => {
      n++
      return read(id)
    }
    const pixels = await inspectPixels(
      v,
      [
        [0, 0],
        [63, 31],
      ],
      { resources: ['display.color'] },
    )
    assert.equal(n, 1)
    assert.equal(pixels.samples[1].tile, 7)
    assert.equal(pixels.samples[0].channels['display.color'].length, 4)
    assert.equal(pixels.submission, v.inspect().submission)
    for (const name of ['output.encode', 'temporal.resolve', 'geometry.draw']) {
      const op = pixels.operations.find((o) => o.pass === name)!
      assert.ok(op.path.length > 0)
      assert.ok(
        pixels.dispatches.some(
          (d) => d.kind === 'pass' && d.pass === name && op.dispatches.includes(d.index),
        ),
      )
    }
    const detail = await inspectPixels(v, [[1, 2]])
    assert.equal(detail.samples[0].channels['scene.depth'].length, 1)
    assert.equal(detail.samples[0].virtual, null)
    await assert.rejects(inspectPixels(v, [[64, 1]]), /outside/)
    await assert.rejects(inspectPixels(v, [[0, 0]], { resources: ['not-here'] }), /attachment/)
    v.capture = async (id) => {
      const image = await read(id)
      run(v, 1, 2)
      return image
    }
    await assert.rejects(inspectPixels(v, [[1, 2]]), /changed/)
  } finally {
    kit.renderer.dispose()
    kit.device.dispose()
  }
})
test('compact virtual provenance rejects stale slots, overflow and hardware depth wins', () => {
  const tiles = new Uint32Array([0, 0, 1, 1, 1, 0, 0, 0])
  const cells = new Uint32Array(512),
    args = new Uint32Array([6, 1, 0, 0])
  new Float32Array(cells.buffer)[34] = 0.25
  cells[35] = (7 << 16) + 4
  const hit = () => virtualSample(1, [17, 1], tiles, args, cells, 0.5)
  assert.deepEqual(hit(), {
    kind: 'candidate',
    instanceSlot: 7,
    triangle: 3,
    depth: 0.25,
    matchesDepth: false,
  })
  assert.equal(virtualSample(0, [1, 1], tiles, args, cells).kind, 'empty')
  tiles[2] = 0
  assert.throws(hit, /back-reference/)
  args[1] = 0
  assert.equal(hit().kind, 'hardwareFallback')
  tiles[3] = 0
  assert.equal(hit().kind, 'empty')
})
