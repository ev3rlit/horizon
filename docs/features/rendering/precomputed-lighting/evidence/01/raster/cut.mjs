// CPU decomposition of the current preview for a single observation, without changing product code.
import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { scanFrame } from '../../../../../../../examples/rendering/spatial-scan/offline.ts'
import { dataOf, linkFrame } from '../../../../../../../packages/rendering/src/offline/frame.ts'
import { displaceWorld } from '../../../../../../../packages/rendering/src/offline/geometry.ts'
const clock = () => performance.now()
const elapsed = (a, b) => Math.round((b - a) * 100) / 100
// The geometry is compared directly, including the typed array bytes for all instances.
for (const [shot, detail, size, change] of [
  [0, false, [1280, 1920], { gain: 0 }],
  [1, false, [2582, 1080], { sunSide: -1 }],
  [1, true, [1400, 1960], { seam: 0 }],
]) {
  let first
  for (const edit of [{}, change]) {
    const start = clock()
    const frame = scanFrame(shot, { size, detail, frame: 0, time: 0, ...edit })
    const { scene } = dataOf(frame)
    const frozen = clock()
    const { geometry } = linkFrame(frame)
    const linked = clock()
    const cut = displaceWorld(scene.world, geometry)
    const displaced = clock()
    const environment = { ...cut.environment }
    delete environment['time.seconds']
    const delivered = structuredClone({ ...cut, environment })
    const cloned = clock()
    const same = displaceWorld(cut, geometry)
    const alreadyCut = clock()
    assert.equal(same, cut)
    const h = createHash('sha256')
    const meshes = delivered.meshes.map((m) => {
      for (const x of [m.positions, m.normals, m.indices, m.uvs, m.colors, m.tangents]) {
        if (x) h.update(new Uint8Array(x.buffer, x.byteOffset, x.byteLength))
      }
      return [m.id, m.positions.length, m.indices.length]
    })
    h.update(JSON.stringify([meshes, delivered.instances]))
    const hash = h.digest('hex')
    first ??= hash
    assert.equal(hash, first)
    const generated = meshes.filter(([id]) => id.startsWith('displaced/'))
    assert(generated.length)
    console.log(
      JSON.stringify({
        size,
        edit,
        hash,
        generated,
        ms: {
          input: elapsed(start, frozen),
          link: elapsed(frozen, linked),
          displace: elapsed(linked, displaced),
          clone: elapsed(displaced, cloned),
          sameCutSameBinding: elapsed(cloned, alreadyCut),
        },
      }),
    )
  }
}
