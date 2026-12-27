import assert from 'node:assert/strict'
import { skeleton, joint, type Skeleton } from '@everlight/articulation'
import { pose, type BoundClip } from '@everlight/pose'
import { transform, quat, type Vec3 } from 'everlight-engine/spatial'
import * as a from 'everlight-engine/animation'
import { quantity } from 'everlight-engine/units'
import { check } from './check.js'
import {
  x,
  y,
  zero,
  negX,
  xy,
  unit,
  invalid,
  quarter,
  flat,
  plane,
  near,
  vector,
  total,
  keys,
  root,
  mid,
  tip,
  body,
  solo,
  other,
  mirror,
  base,
  otherBase,
  raised,
  placed,
} from './rig-data.js'
const loose = skeleton.joint('loose', null)
const extra = skeleton.define('Body', [loose])
const forest = skeleton.define('Body', [root, loose])
const label = skeleton.rename('root', 'tip', body)
const tagged = skeleton.define('Body', [root, mid, { ...tip, tags: ['tool'] }])
const role = skeleton.role('tip', 'tool', body)
const socket = skeleton.socket('tip', { translation: x }, body)
const endpoint = (s: Skeleton) => transform.applyPoint(pose.forward(pose.rest(s)).globals.tip, zero)
const double: Vec3 = [2, 0, 0]
const selectTotal = total('Valid skeletons always yield a selection, including the empty selection.')
check(
  79,
  () => assert.deepEqual(skeleton.define('Body', [tip, root, mid]).keys, keys),
  () => assert.equal(skeleton.define('Body', [root]).keys.length, 1),
  () => skeleton.define('Body', [root, root]),
)
check(
  80,
  () => vector(skeleton.joint('leaf', 'root', { translation: y }).rest.translation, y),
  () => assert.equal(skeleton.joint('origin', null).parent, null),
  () => skeleton.joint('bad', null, { rotation: invalid }),
)
check(
  81,
  () => assert.equal(joint.depth('k1', skeleton.chain('k', 2, x, solo, 'root')), 2),
  () => assert.equal(skeleton.chain('k', 1, zero, solo).keys.length, 2),
  () => skeleton.chain('k', 512, x, solo),
)
check(
  82,
  () => assert.equal(joint.parent('loose', skeleton.branch('tip', extra, body)), 'tip'),
  () => assert.equal(skeleton.branch('root', extra, solo).keys.length, 2),
  () => skeleton.branch('root', forest, body),
)
check(
  83,
  () =>
    vector(joint.get('hat/loose', skeleton.attach('tip', extra, socket, 'hat/')).rest.translation, x),
  () => assert.equal(skeleton.attach('root', solo, solo, 'next/').keys.length, 2),
  () => skeleton.attach('root', solo, solo, ''),
)
check(
  84,
  () => assert.equal(skeleton.detach('mid', body).remaining?.keys.length, 1),
  () => assert.equal(skeleton.detach('root', body).remaining, null),
  () => skeleton.detach('lost', body),
)
check(
  85,
  () => assert.deepEqual(skeleton.merge([solo, extra]), forest),
  () => assert.deepEqual(skeleton.merge([body]), body),
  () => skeleton.merge([solo, solo]),
)
check(
  86,
  () => assert.deepEqual(skeleton.extract(['tip'], 'ancestors', body).keys, keys),
  () => vector(endpoint(skeleton.extract(['tip'], 'resolved', body)), double),
  () => skeleton.extract(['lost'], 'ancestors', body),
)
check(
  87,
  () =>
    vector(
      endpoint(skeleton.insert('tip', skeleton.joint('pin', 'mid', { translation: [0.5, 0, 0] }), body)),
      double,
    ),
  () => vector(endpoint(skeleton.insert('root', loose, body)), double),
  () => skeleton.insert('tip', loose, body),
)
check(
  88,
  () => vector(endpoint(skeleton.remove('mid', 'reparent', body)), double),
  () => assert.deepEqual(skeleton.remove('mid', 'subtree', body).keys, ['root']),
  () => skeleton.remove('mid', 'leaf', body),
)
check(
  89,
  () => vector(endpoint(skeleton.reparent('tip', 'root', 'resolved', body)), double),
  () => vector(endpoint(skeleton.reparent('tip', null, 'local', body)), x),
  () => skeleton.reparent('root', 'tip', 'local', body),
)
check(
  90,
  () => assert.equal(skeleton.rename('tip', 'end', body).joints[2].label, 'end'),
  () => assert.equal(skeleton.rename('tip', 'root', body).signature, body.signature),
  () => skeleton.rename('lost', 'end', body),
)
check(
  91,
  () => vector(endpoint(skeleton.mirror(plane, mirror, body)), [-2, 0, 0]),
  () => vector(endpoint(skeleton.mirror(plane, mirror, skeleton.mirror(plane, mirror, body))), double),
  () => skeleton.mirror(plane, {}, body),
)
check(
  92,
  () => vector(endpoint(skeleton.orient('mid', quarter, body)), xy),
  () => vector(endpoint(skeleton.orient('root', unit, body)), double),
  () => skeleton.orient('mid', invalid, body),
)
check(
  93,
  () => near(skeleton.resample(keys, 5, body).lengthError, 0),
  () => assert.equal(skeleton.resample(keys, 2, body).skeleton.keys.length, 2),
  () => skeleton.resample(keys, 1, body),
)
check(
  94,
  () => vector(joint.get('tip', skeleton.scale(2, socket)).socket!.translation, double),
  () => vector(endpoint(skeleton.scale(1, body)), double),
  () => skeleton.scale(0, body),
)
check(
  95,
  () => vector(endpoint(skeleton.rest({ mid: raised.locals.mid }, body)), xy),
  () => vector(endpoint(skeleton.rest({}, body)), double),
  () => skeleton.rest({ lost: mid.rest }, body),
)
check(
  96,
  () => assert.deepEqual(joint.byRole('grip', skeleton.role('tip', 'grip', body)), ['tip']),
  () => assert.equal(joint.get('tip', skeleton.role('tip', 'tool', role)).roles?.length, 1),
  () => skeleton.role('lost', 'tool', body),
)
check(
  97,
  () =>
    vector(joint.get('mid', skeleton.socket('mid', { translation: y }, body)).socket!.translation, y),
  () => vector(joint.get('root', skeleton.socket('root', {}, solo)).socket!.translation, zero),
  () => skeleton.socket('lost', {}, body),
)
check(
  98,
  () =>
    assert.ok(
      joint.get('guide', skeleton.virtualJoint('guide', 'tip', { translation: x }, body)).virtual,
    ),
  () => assert.equal(skeleton.virtualJoint('guide', 'root', {}, solo).keys.length, 2),
  () => skeleton.virtualJoint('tip', 'root', {}, body),
)
check(
  99,
  () => assert.deepEqual(skeleton.validate(body).keys, keys),
  () => assert.equal(skeleton.validate(solo).keys.length, 1),
  () => skeleton.validate({ ...body, signature: 'wrong' }),
)
check(
  1037,
  () => assert.deepEqual(skeleton.reduce(['mid'], body).loss.removed, ['tip']),
  () => assert.deepEqual(skeleton.reduce([], socket).skeleton.keys, keys),
  () => skeleton.reduce(['root'], body, ['lost']),
)
check(
  122,
  () =>
    assert.deepEqual(
      joint.select((j) => j.parent === null, body),
      ['root'],
    ),
  () =>
    assert.deepEqual(
      joint.select(() => false, body),
      [],
    ),
  selectTotal,
)
check(
  123,
  () => assert.deepEqual(joint.byName('mid', body), ['mid']),
  () => assert.deepEqual(joint.byName('tip', label), ['root', 'tip']),
  selectTotal,
)
check(
  124,
  () => assert.deepEqual(joint.byRole('tool', role), ['tip']),
  () => assert.deepEqual(joint.byRole('tool', body), []),
  selectTotal,
)
check(
  125,
  () => assert.deepEqual(joint.byTag('tool', tagged), ['tip']),
  () => assert.deepEqual(joint.byTag('tool', solo), []),
  selectTotal,
)
check(
  126,
  () => assert.equal(joint.parent('tip', body), 'mid'),
  () => assert.equal(joint.parent('root', body), null),
  () => joint.parent('lost', body),
)
check(
  127,
  () => assert.deepEqual(joint.children('root', body), ['mid']),
  () => assert.deepEqual(joint.children('tip', body), []),
  () => joint.children('lost', body),
)
check(
  128,
  () => assert.deepEqual(joint.ancestors('tip', body), ['mid', 'root']),
  () => assert.deepEqual(joint.ancestors('root', body), []),
  () => joint.ancestors('lost', body),
)
check(
  129,
  () => assert.deepEqual(joint.descendants('root', body), ['mid', 'tip']),
  () => assert.deepEqual(joint.descendants('tip', body), []),
  () => joint.descendants('lost', body),
)
check(
  130,
  () => assert.deepEqual(joint.path('tip', 'root', body), ['tip', 'mid', 'root']),
  () => assert.deepEqual(joint.path('tip', 'tip', body), ['tip']),
  () => joint.path('root', 'loose', forest),
)
check(
  131,
  () => assert.equal(joint.root('tip', body), 'root'),
  () => assert.equal(joint.root('loose', forest), 'loose'),
  () => joint.root('lost', body),
)
check(
  132,
  () => assert.deepEqual(joint.leaves(body), ['tip']),
  () => assert.deepEqual(joint.leaves(forest), ['loose', 'root']),
  selectTotal,
)
check(
  133,
  () => assert.deepEqual(joint.chain('root', 'tip', body), keys),
  () => assert.deepEqual(joint.chain('root', 'root', body), ['root']),
  () => joint.chain('tip', 'root', body),
)
check(
  134,
  () => assert.equal(joint.depth('tip', body), 2),
  () => assert.equal(joint.depth('root', body), 0),
  () => joint.depth('lost', body),
)
const metric = (a: Vec3, b: Vec3) => Math.hypot(...a.map((x, i) => x - b[i]))
check(
  135,
  () => assert.equal(joint.nearest(x, metric, placed), 'mid'),
  () => assert.equal(joint.nearest([0.5, 0, 0], metric, placed), 'mid'),
  () => joint.nearest(x, () => NaN, placed),
)
check(
  136,
  () => near(joint.distance('root', 'tip', 'chain', pose.forward(raised)), 2),
  () => near(joint.distance('tip', 'tip', 'direct', placed), 0),
  () => joint.distance('lost', 'tip', 'direct', placed),
)
check(
  137,
  () => assert.equal(joint.symmetry('left', { left: 'right', right: 'left' }), 'right'),
  () => assert.equal(joint.symmetry('root', mirror), 'root'),
  () => joint.symmetry('root', { root: 'tip' }),
)
const source = a.skeleton(
  a.space('Body', 'm'),
  a.joint('root', null, a.slide('x', a.drive('shift', 'm'))),
)
const sample: BoundClip = {
  skeleton: body,
  tracks: [
    {
      key: 'mid',
      component: 'translation',
      interpolation: 'LINEAR',
      times: [0.25, 0.75],
      values: [x, y],
    },
  ],
}
const patch = pose.patchOf(body, { mid: { rotation: quarter } })
const foreign = pose.patchOf(other, {})
const delta = pose.delta(base, raised)
const v = pose.velocity(base, 1, raised)
const norm = { translation: 1, rotation: 1, scale: 1 }
check(
  149,
  () => vector(pose.rest(body).locals.mid.translation, x),
  () => vector(pose.rest(solo).locals.root.translation, zero),
  () => pose.rest({ ...body, rows: {} }),
)
check(
  150,
  () => vector(pose.identity(body).locals.mid.translation, zero),
  () => assert.deepEqual(pose.identity(solo).locals, pose.rest(solo).locals),
  total('All linked skeleton keys admit an identity transform regardless of rest length.'),
)
check(
  151,
  () => vector(pose.fromTransforms(body, raised.locals).locals.mid.rotation, quarter),
  () => assert.equal(pose.fromTransforms(solo, { root: root.rest }).kind, 'local'),
  () => pose.fromTransforms(body, {}),
)
check(
  152,
  () => vector(pose.sample(sample, 0.5).locals.mid.translation!, [0.5, 0.5, 0]),
  () => vector(pose.sample(sample, 0).locals.mid.translation!, x),
  () => pose.sample(sample, -1),
)
check(
  153,
  () => vector(pose.drive({ shift: quantity('m', 2) }, source).locals.root.translation, double),
  () => vector(pose.drive({ shift: quantity('m', 0) }, source).locals.root.translation, zero),
  () => pose.drive({}, source),
)
check(
  154,
  () => vector(pose.get('mid', base).translation, x),
  () => vector(pose.get('root', base).translation, zero),
  () => pose.get('lost', base),
)
check(
  155,
  () => vector(pose.set('tip', root.rest, base).locals.tip.translation, zero),
  () => assert.deepEqual(pose.set('tip', tip.rest, base), base),
  () => pose.set('lost', tip.rest, base),
)
check(
  156,
  () => vector(pose.patch(patch, base).locals.mid.rotation, quarter),
  () => assert.deepEqual(pose.patch(pose.patchOf(body, {}), base), base),
  () => pose.patch(foreign, base),
)
check(
  157,
  () => vector(pose.fill(patch, base).locals.mid.translation, x),
  () =>
    vector(
      pose.fill(pose.patchOf(body, { mid: { translation: zero } }), base).locals.mid.translation,
      zero,
    ),
  () => pose.fill(foreign, base),
)
check(
  158,
  () => assert.deepEqual(Object.keys(pose.extract({ mid: 1 }, base).locals), ['mid']),
  () => assert.deepEqual(pose.extract({ mid: 0 }, base).locals, {}),
  () => pose.extract({ mid: 2 }, base),
)
check(
  159,
  () => near(quat.angle(unit, pose.mix(0.5, raised, base).locals.mid.rotation), Math.PI / 4),
  () => assert.deepEqual(pose.mix(0, raised, base), base),
  () => pose.mix(0, otherBase, base),
)
check(
  160,
  () => near(quat.angle(unit, pose.blend([1, 1], [base, raised]).locals.mid.rotation), Math.PI / 4),
  () => assert.deepEqual(pose.blend([1], [base]), base),
  () => pose.blend([0], [base]),
)
check(
  161,
  () =>
    near(quat.angle(unit, pose.layer({ mid: 0.5 }, patch, 1, base).locals.mid.rotation), Math.PI / 4),
  () => assert.deepEqual(pose.layer({}, patch, 1, base), base),
  () => pose.layer({ mid: -1 }, patch, 0, base),
)
check(
  162,
  () => vector(pose.delta(base, raised).locals.mid.rotation, quarter),
  () => vector(pose.delta(base, base).locals.mid.rotation, unit),
  () => pose.delta(base, otherBase),
)
check(
  163,
  () => vector(pose.add(delta, 1, base).locals.mid.rotation, quarter),
  () => vector(pose.add(delta, 0, base).locals.mid.rotation, unit),
  () => pose.add(delta, 2, base),
)
check(
  164,
  () => vector(pose.subtract(delta, raised).locals.mid.rotation, unit),
  () => vector(pose.subtract(pose.delta(base, base), base).locals.mid.translation, x),
  () => pose.subtract(delta, otherBase),
)
check(
  165,
  () => near(quat.angle(unit, pose.scaleDelta(0.5, delta).locals.mid.rotation), Math.PI / 4),
  () => vector(pose.scaleDelta(0, delta).locals.mid.rotation, unit),
  () => pose.scaleDelta(-1, delta),
)
check(
  166,
  () => assert.deepEqual(Object.keys(pose.mask({ root: 1 }, raised).locals), ['root']),
  () => assert.deepEqual(pose.mask({}, base).locals, {}),
  () => pose.mask({ lost: 0 }, base),
)
check(
  167,
  () => vector(pose.mirror(mirror, plane, base).locals.mid.translation, negX),
  () => vector(pose.mirror(mirror, plane, pose.mirror(mirror, plane, base)).locals.mid.translation, x),
  () => pose.mirror({}, plane, base),
)
check(
  168,
  () => vector(transform.applyPoint(pose.forward(raised).globals.tip, zero), xy),
  () => vector(transform.applyPoint(pose.forward(base).globals.root, zero), zero),
  () => pose.forward({ ...base, locals: {} }),
)
check(
  169,
  () => vector(pose.toLocal(pose.forward(raised)).locals.mid.rotation, quarter),
  () => vector(pose.toLocal(placed).locals.root.translation, zero),
  () => pose.toLocal({ ...placed, globals: { ...placed.globals, root: flat } }),
)
check(
  170,
  () => vector(transform.applyPoint(pose.at('tip', placed), zero), double),
  () => vector(transform.applyPoint(pose.at('root', placed), zero), zero),
  () => pose.at('lost', placed),
)
check(
  171,
  () => near(pose.distance(norm, base, raised), (Math.PI / 2) ** 2),
  () => near(pose.distance(norm, base, base), 0),
  () => pose.distance({ ...norm, rotation: 0 }, base, base),
)
check(
  172,
  () => vector(pose.velocity(base, 1, raised).values.mid.angular, [0, 0, Math.PI / 2]),
  () => vector(pose.velocity(base, 1, base).values.mid.angular, zero),
  () => pose.velocity(base, 0, raised),
)
check(
  173,
  () => vector(pose.predict(v, 1, base, 1).locals.mid.rotation, quarter),
  () => vector(pose.predict(v, 0, base, 1).locals.mid.rotation, unit),
  () => pose.predict(v, 2, base, 1),
)
check(
  174,
  () =>
    vector(
      pose.normalize({
        ...base,
        locals: { ...base.locals, mid: { ...mid.rest, rotation: [0, 0, 0, 2] } },
      }).locals.mid.rotation,
      unit,
    ),
  () => vector(pose.normalize(base).locals.root.rotation, unit),
  () => pose.normalize({ ...base, locals: { ...base.locals, mid: { ...mid.rest, rotation: invalid } } }),
)
check(
  175,
  () => assert.deepEqual(pose.validate(body, base), base),
  () => assert.deepEqual(pose.validate(solo, pose.rest(solo)), pose.rest(solo)),
  () => pose.validate(body, otherBase),
)
