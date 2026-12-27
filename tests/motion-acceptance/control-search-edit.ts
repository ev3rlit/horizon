import assert from 'node:assert/strict'
import { motionDatabase, motionFeature, motionSearch } from '@everlight/motion-search'
import { keyframe, animation, take } from '@everlight/motion-authoring'
import { clip } from '@everlight/motion'
import { curve } from 'everlight-engine/curves'
import { check } from './check.js'
const stats = { revision: 'run:1', mean: [1, 1], scale: [1, 2], weights: [1, 4] }
const left = { id: 'left', vector: [2, 1], contacts: ['L'] },
  right = { id: 'right', vector: [1, 2], contacts: ['R'], tags: ['jump'] }
const rows = [right, left],
  index = motionDatabase.index(stats, rows)
const q = { vector: [1, 1], revision: 'run:1', required: [] }
check(
  842,
  () => assert.equal(motionDatabase.define(stats, rows).rows.length, 2),
  () => assert.equal(motionDatabase.define(stats, [left]).s.revision, 'run:1'),
  () => motionDatabase.define(stats, []),
)
check(
  843,
  () => assert.equal(motionDatabase.add([left], right)[1].id, 'right'),
  () => assert.equal(motionDatabase.add([], left).length, 1),
  () => motionDatabase.add(rows, left),
)
check(
  844,
  () => assert.deepEqual(motionDatabase.index(stats, rows).data[0].features, [0, 1]),
  () => assert.ok(Object.isFrozen(motionDatabase.index(stats, [left]).data)),
  () => motionDatabase.index({ ...stats, revision: '' }, rows),
)
check(
  845,
  () =>
    assert.deepEqual(
      motionFeature.pose([
        [1, 0],
        [2, 0],
      ]),
      [1, 0, 2, 0],
    ),
  () => assert.deepEqual(motionFeature.pose([[0]]), [0]),
  () => motionFeature.pose([]),
)
check(
  846,
  () => assert.deepEqual(motionFeature.velocity([1], [3], 0.5), [4]),
  () => assert.deepEqual(motionFeature.velocity([1], [1], 1), [0]),
  () => motionFeature.velocity([0], [1], 0),
)
check(
  847,
  () => assert.deepEqual(motionFeature.trajectory([[1], [2]]), [1, 2]),
  () => assert.deepEqual(motionFeature.trajectory([[0]]), [0]),
  () => motionFeature.trajectory([[Infinity]]),
)
check(
  848,
  () => assert.deepEqual(motionFeature.contact(['L', 'R'], ['R']), [0, 1]),
  () => assert.deepEqual(motionFeature.contact(['L'], []), [0]),
  () => motionFeature.contact(['L'], ['R']),
)
check(
  849,
  () => assert.deepEqual(motionFeature.normalize([1, 3], stats), [0, 1]),
  () => assert.deepEqual(motionFeature.normalize([1, 1], stats), [0, 0]),
  () => motionFeature.normalize([1, 1], { ...stats, scale: [1, 0] }),
)
check(
  850,
  () => assert.deepEqual(motionFeature.weight([1, 2], [1, 4]), [1, 4]),
  () => assert.deepEqual(motionFeature.weight([1, 2], [0, 1]), [0, 2]),
  () => motionFeature.weight([1], [0]),
)
check(
  851,
  () => assert.equal(motionSearch.query(index, q).length, 2),
  () => assert.equal(motionSearch.query(index, { ...q, required: ['none'] }).length, 0),
  () => motionSearch.query(index, { ...q, revision: 'old' }),
)
check(
  852,
  () => assert.equal(motionSearch.distance([1, 1], [4, 5]), 25),
  () => assert.equal(motionSearch.distance([1], [1]), 0),
  () => motionSearch.distance([1], [1, 2]),
)
check(
  853,
  () => assert.equal(motionSearch.filter(index, [], ['jump'])[0].id, 'left'),
  () => assert.deepEqual(motionSearch.filter(index, ['L', 'R']), []),
  () => motionSearch.filter(index, ['L', 'L']),
)
check(
  854,
  () => assert.equal(motionSearch.nearest(index, q).id, 'left'),
  () => assert.equal(motionSearch.nearest(index, q, 4).length, 2),
  () => motionSearch.nearest(index, q, 0),
)
check(
  855,
  () => assert.equal(motionSearch.rank(index, { ...q, current: 'right', switchCost: 1 })[0].id, 'right'),
  () => assert.equal(motionSearch.rank(index, q)[0].id, 'left'),
  () => motionSearch.rank(index, { ...q, switchCost: -1 }),
)
check(
  856,
  () => assert.equal(motionSearch.select(index, { ...q, required: ['R'] }).id, 'right'),
  () => assert.equal(motionSearch.select(index, q, 1).length, 1),
  () => motionSearch.select(index, { ...q, required: ['none'] }),
)
check(
  857,
  () => assert.equal(motionSearch.continuity('run', 'walk', 2), 2),
  () => assert.equal(motionSearch.continuity('run', 'run', 2), 0),
  () => motionSearch.continuity('run', 'walk', -1),
)

const k = curve.keyframes(
    [
      { x: 0, y: 0 },
      { x: 0.5, y: 0.5 },
      { x: 1, y: 1 },
    ],
    's',
    'm',
  ),
  h = curve.hermite(k.keys)
const walk = clip.define(1, { foot: k }, [{ id: 'heel', at: 0.5 }]),
  edited = clip.define(1, { foot: keyframe.scale([1], 0, 2, k) }, walk.markers)
const raw = take.revision(walk),
  frames = [{ at: 0, committed: true, channels: { foot: 0 } }]
const session = { granted: true, frames, clock: [0, 1] },
  rest = { rest: 'rig:1' }
check(
  1011,
  () => assert.equal(keyframe.insert(k, 0.25, 0.3).keys[1].y, 0.3),
  () => assert.equal(keyframe.insert(k, -1, -1).keys[0].x, -1),
  () => keyframe.insert(k, 0.5, 0),
)
check(
  1012,
  () => assert.equal(keyframe.remove(1, k).keys.length, 2),
  () => assert.equal(keyframe.remove(0, k).keys[0].x, 0.5),
  () => keyframe.remove(0, curve.constant(1)),
)
check(
  1013,
  () => assert.equal(keyframe.move(1, 0.4, k).keys[1].x, 0.4),
  () => assert.equal(keyframe.move(0, -0.5, k).keys[0].x, -0.5),
  () => keyframe.move(1, 1, k),
)
check(
  1014,
  () => assert.equal(keyframe.scale([1], 0, 2, k).keys[1].y, 1),
  () => assert.equal(keyframe.scale([1], 0, 0, k).keys[1].y, 0),
  () => keyframe.scale([3], 0, 1, k),
)
check(
  1015,
  () => assert.equal(keyframe.tangent(1, 2, 3, h).keys[1].outSlope, 3),
  () => assert.equal(keyframe.tangent(0, 0, 0, h).keys[0].inSlope, 0),
  () => keyframe.tangent(0, 0, 0, k),
)
check(
  1016,
  () => assert.equal(keyframe.snap(0.2, k).keys[1].x, 0.2 * 3),
  () => assert.deepEqual(keyframe.snap(0.5, k), k),
  () => keyframe.snap(1, k),
)
check(
  1017,
  () => assert.equal(keyframe.reduce(0.1, k).removed, 1),
  () => assert.equal(keyframe.reduce(0, k, [0.5]).maximum, 0),
  () => keyframe.reduce(1, edited.channels.foot, [0.5]),
)
check(
  1018,
  () => assert.equal(animation.bake(walk, [0, 1], 4).value.channels.foot.keys.length, 5),
  () => assert.equal(animation.bake(walk, [0, 1], 1).rate, 1),
  () => animation.bake(walk, [0, 1], 0),
)
check(
  1019,
  () => assert.deepEqual(animation.record(frames, [0, 1], [0, 1]).missing, [1]),
  () => assert.equal(animation.record(frames, [0, 0], [0]).frames.length, 1),
  () => animation.record(frames, [0, 1], [0, 0]),
)
check(
  1020,
  () => assert.deepEqual(animation.capture(session, rest).missing, [1]),
  () => assert.equal(animation.capture({ ...session, frames: [] }, rest).frames.length, 0),
  () => animation.capture({ ...session, granted: false }, rest),
)
check(
  1021,
  () => assert.equal(animation.clean(['reduce'], [], raw).value.revision, 1),
  () => assert.equal(animation.clean([], [], raw).loss.maximum, 0),
  () => animation.clean(['reduce'], [], take.revision(edited), 1),
)
check(
  1022,
  () => assert.equal(animation.compare(walk, edited).maximum, 0.5),
  () => assert.equal(animation.compare(walk, walk).maximum, 0),
  () => animation.compare(walk, walk, () => -1),
)
check(
  1023,
  () => assert.equal(animation.preview(walk, [0.5])[0].channels.foot, 0.5),
  () => assert.deepEqual(animation.preview(walk, [0])[0].events, []),
  () => animation.preview(walk, [NaN]),
)
