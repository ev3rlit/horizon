import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { animation, type Request } from '@everlight/motion-runtime'
import { inspect } from '@everlight/motion-inspect'
import { skeleton } from '@everlight/articulation'
import { pose } from '@everlight/pose'
import { clip } from '@everlight/motion'
import { compileAnimationSource } from 'everlight-engine/animation'
import { geometry } from 'everlight-engine/geometry'
import { curve } from 'everlight-engine/curves'
import { garden } from '../../examples/motion/reed.js'
import { check } from './check.js'
const cost = { microseconds: 7, bytes: 32, samples: 1 }
const left: Request = {
  scope: { id: 'deck', generation: 1 },
  clock: 'sim',
  tick: 3,
  placement: 'left',
  key: 'walk',
  revision: '1',
  views: 0,
  required: true,
  cost,
}
const right = { ...left, placement: 'right', views: 1, required: false }
const both = [right, left],
  corrupt = { ...left, tick: -1 }
const sample = () => ({ height: 0 }),
  solve = (p: { height: number }, r: Request) => (p.height += r.placement === 'left' ? 1 : 2)
check(
  1029,
  () => assert.equal(animation.lod(5, [1, 3, 10]), 2),
  () => assert.equal(animation.lod(3, [1, 3], 1), 1),
  () => animation.lod(0, [1, 1]),
)
check(
  1030,
  () => assert.equal(animation.cadence(4, 3), false),
  () => assert.equal(animation.cadence(0, 1), true),
  () => animation.cadence(1.5, 3),
)
check(
  1031,
  () => assert.deepEqual(animation.budget(both, cost), [left]),
  () => assert.deepEqual(animation.budget([right], 0), []),
  () => animation.budget(both, { ...cost, bytes: 31 }),
)
check(
  1032,
  () => assert.ok(animation.cull({ ...right, views: 0 })),
  () => assert.equal(animation.cull(left), false),
  () => animation.cull({ ...corrupt, required: false }),
)
check(
  1033,
  () => assert.notEqual(animation.cache(left), animation.cache({ ...left, stateRevision: 'new' })),
  () => assert.equal(animation.cache(left), animation.cache(right)),
  () => animation.cache({ ...left, key: '' }),
)
check(
  1034,
  () => assert.equal(animation.sharePose(both, sample, solve).samples, 1),
  () =>
    assert.equal(
      animation.sharePose([left, { ...right, inputRevision: 'v2' }], sample, solve).samples,
      2,
    ),
  () => animation.sharePose([left, corrupt], sample, solve),
)
check(
  1035,
  () => assert.deepEqual(animation.interpolateFrames([0], [2], 0.5), [1]),
  () => assert.deepEqual(animation.interpolateFrames([0], [2], 1), [2]),
  () => animation.interpolateFrames([0], [1, 2], 0.5),
)
check(
  1036,
  () => assert.deepEqual(animation.batch(both, sample, solve).outputs, [2, 1]),
  () =>
    assert.equal(
      animation.batch([left, { ...left, scope: { ...left.scope, generation: 2 } }], sample, solve)
        .samples,
      2,
    ),
  () => animation.batch([left, left], sample, solve),
)
const foot = curve.keyframes([
  { x: 0, y: 0 },
  { x: 0.5, y: 0.5 },
  { x: 1, y: 1 },
])
const source = clip.define(1, { foot }, [{ id: 'lock', at: 0.5 }])
check(
  1039,
  () => {
    const bend = curve.keyframes(
      [
        { x: 0, y: 0 },
        { x: 0.5, y: 0.125 },
        { x: 1, y: 0 },
      ],
      's',
      'rad',
    )
    const packed = clip.compress('linear-f32', 0.125, clip.define(1, { bend }), {
      skeleton: body,
      bindings: [{ joint: 'hip', channel: 'bend', component: 'rotation', axis: [0, 0, 1] }],
    })
    assert.equal(clip.decompress(packed.blob).channels.bend.keys.length, 2)
    assert.ok(Math.abs(packed.loss.world!.maximum - 2 * Math.sin(0.0625)) < 1e-9)
    assert.equal(packed.loss.world!.upperBound, 0.125)
  },
  () => assert.equal(clip.compress(source, 0).markers[0].at, 0.5),
  () => clip.compress(source, -1),
)

const body = skeleton.define('rig', [
  skeleton.joint('hip', null, { translation: [2, 0, 0] }),
  skeleton.joint('foot', 'hip', { translation: [0, -1, 0] }),
])
const local = pose.rest(body)
const asset = geometry.create({ key: 'mark', positions: [[2, 0, 0]], pointKeys: ['toe'] })
const weight = { vertexKey: 'toe', jointKey: 'foot', weight: 1 }
const bound = { rows: [weight], jointKeys: ['hip', 'foot'] }
const document = JSON.parse(
  readFileSync(
    new URL('../../docs/features/character-animation/reed.source.json', import.meta.url),
    'utf8',
  ),
)
const linked = compileAnimationSource(document, garden)
if (!linked.ok) assert.fail(linked.error.code)
const plan = linked.value
const controls = {
  controls: [{ key: 'swing' }],
  drivers: [{ channel: { param: { key: 'swing' } }, target: { key: 'leg' } }],
}
check(
  1048,
  () => assert.equal(inspect.skeleton(body).rows[1].parent, 'hip'),
  () => assert.equal(inspect.skeleton(body).rows[0].parent, null),
  () => inspect.skeleton({ ...body, keys: ['hip', 'hip'] }),
)
check(
  1049,
  () => assert.deepEqual(inspect.pose(local, 'foot').joint?.global.slice(12, 15), [2, -1, 0]),
  () => assert.equal(inspect.pose(pose.forward(local), 'hip').joint?.local[12], 2),
  () => inspect.pose(local, 'hand'),
)
check(
  1050,
  () => assert.deepEqual(inspect.rig(controls, 'swing'), [{ key: 'leg' }]),
  () => assert.deepEqual(inspect.rig({ controls: [] }), []),
  () => inspect.rig(controls, 'unknown'),
)
check(
  1051,
  () => assert.equal(inspect.constraints([{ id: 'reach', weight: 0 }], true)[0].reason, 'zeroWeight'),
  () => assert.deepEqual(inspect.constraints([]), []),
  () => inspect.constraints([{ id: 'a' }, { id: 'a' }]),
)
check(
  1052,
  () =>
    assert.equal(
      inspect.residuals([
        { id: 'hip', error: 1 },
        { id: 'foot', error: -2 },
      ])[0].id,
      'foot',
    ),
  () => assert.deepEqual(inspect.residuals([]), []),
  () => inspect.residuals([{ id: 'leg', error: NaN }]),
)
check(
  1053,
  () => assert.equal(inspect.weights(bound, 'toe').influences[0].slot, 1),
  () => assert.deepEqual(inspect.weights([]), {}),
  () => inspect.weights(bound, 'unknown'),
)
check(
  1054,
  () => assert.deepEqual(inspect.deformation([asset], 'toe').position, [2, 0, 0]),
  () => assert.equal(inspect.deformation(asset).points, 1),
  () => inspect.deformation(asset, 'arch'),
)
check(
  1055,
  () => assert.deepEqual(inspect.motion({ values: { foot: 1 }, executed: ['a'] }).outputs, ['foot']),
  () => assert.deepEqual(inspect.motion({ values: {}, executed: [] }).executed, []),
  () => inspect.motion({ values: {}, executed: ['a', 'a'] }),
)
check(
  1056,
  () => assert.deepEqual(inspect.contacts({ heel: {}, arch: {} }), ['arch', 'heel']),
  () => assert.deepEqual(inspect.contacts({}), []),
  () => inspect.contacts({ '': {} }),
)
check(
  1057,
  () =>
    assert.equal(inspect.solver({ status: 'stalled', iterations: 3, publishable: false }).iterations, 3),
  () =>
    assert.equal(
      inspect.solver({ status: 'converged', iterations: 0, publishable: true }).publishable,
      true,
    ),
  () => inspect.solver({ status: 'invalid', iterations: -1, publishable: false }),
)
check(
  1058,
  () => assert.deepEqual(inspect.dependencies(plan, 'sockets'), ['axis', 'bent', 'placed']),
  () => assert.equal(inspect.dependencies(plan, 'stem').length, 5),
  () => inspect.dependencies(plan, 'absent'),
)
check(
  1059,
  () =>
    assert.deepEqual(inspect.cost(both, { cpuMicroseconds: 4 }), {
      samples: 1,
      solves: 2,
      requests: 2,
      cpuMicroseconds: 4,
      gpuMicroseconds: null,
      transferBytes: null,
    }),
  () => assert.equal(inspect.cost([]).samples, 0),
  () => inspect.cost(both, { transferBytes: -1 }),
)
check(
  1060,
  () => assert.equal(inspect.provenance(plan, 'stem').at(-1)?.id, 'flex'),
  () => assert.equal(inspect.provenance(plan, 'sockets')[0].id, 'axis'),
  () => inspect.provenance(plan, 'missing'),
)
