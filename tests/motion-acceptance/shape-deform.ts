import assert from 'node:assert/strict'
import { check } from './check.js'
import { geometry } from 'everlight-engine/geometry'
import { quat, transform, type Vec3 } from 'everlight-engine/spatial'
import { morph, deform } from '@everlight/deformation'
const eq: typeof assert.deepEqual = assert.deepEqual
function near(x: number, y: number) {
  assert.ok(Math.abs(x - y) < 1e-9)
}
const O: Vec3 = [0, 0, 0],
  X: Vec3 = [1, 0, 0],
  Y: Vec3 = [0, 1, 0],
  Z: Vec3 = [0, 0, 1]
const g = geometry.create({ key: 'p', positions: [X], pointKeys: ['p'] })
const other = geometry.create({ ...g, revision: 2 })
const diagonal = geometry.create({ key: 'tilted', positions: [[1, 1, 0]] })
const elevated = deform.translate(Y, g)
const a = morph.target('lift', g, { positions: [Y] }),
  b = morph.target('side', g, { positions: [Z] })
const identity = geometry.correspond(g, g, {})
const half = geometry.correspond(g, other, {})
const wrong = geometry.correspond(other, g, {})
const down = morph.target('down', g, { positions: [[0, -1, 0]] })
check(
  577,
  () => eq(morph.target('a', g, { positions: [X] }).key, 'a'),
  () => eq(morph.target('o', g, { positions: [O] }).deltas.positions, [O]),
  () => morph.target('bad', g, { positions: [] }),
)
check(
  578,
  () => eq(morph.delta(g, elevated).positions, [Y]),
  () => eq(morph.delta(g, g).positions, [O]),
  () => morph.delta(g, other),
)
check(
  579,
  () => eq(morph.blend([1, 1], [a, b]).positions, [[0, 1, 1]]),
  () => eq(morph.blend([1, 1], [a, down]).positions, [O]),
  () => morph.blend([1], [a, b]),
)
check(
  580,
  () => eq(morph.interpolate(0.5, a, b).positions, [[0, 0.5, 0.5]]),
  () => eq(morph.interpolate(0, a, b).positions, [Y]),
  () => morph.interpolate(NaN, a, b),
)
check(
  581,
  () => eq(morph.inBetween([0, 1], [a, b], 0.5).positions, [[0, 0.5, 0.5]]),
  () => eq(morph.inBetween([0, 1], [a, b], 1).positions, [Z]),
  () => morph.inBetween([1, 1], [a, b], 1),
)
check(
  582,
  () => eq(morph.mask({ p: 0.25 }, a).deltas.positions, [[0, 0.25, 0]]),
  () => eq(morph.mask({ p: 0 }, a).deltas.positions, [O]),
  () => morph.mask({}, a),
)
check(
  583,
  () => eq(morph.mirror(Y, { p: 'p' }, a).deltas.positions, [[0, -1, 0]]),
  () => eq(morph.mirror(X, { p: 'p' }, a).deltas.positions, [Y]),
  () => morph.mirror(O, { p: 'p' }, a),
)
check(
  584,
  () => eq(morph.transfer(half, a).value.geometry.revision, 2),
  () => eq(morph.transfer(identity, a).value.deltas, a.deltas),
  () => morph.transfer(wrong, a),
)
check(
  585,
  () => eq(morph.corrective('arm', a).driver, 'arm'),
  () => eq(morph.corrective('x', down).target, down),
  () => morph.corrective('', a),
)
const lossy = morph.target('f', g, { positions: [[0.1, 0.2, 0.3]] })
check(
  586,
  () => assert.ok(morph.compress('float32', 1e-6, lossy).error > 0),
  () => eq(morph.compress('float32', 0, a).error, 0),
  () => morph.compress('float32', 0, lossy),
)
check(
  587,
  () => eq(morph.validate(g, [a, b]).ok, true),
  () => eq(morph.validate(g, []).keys, []),
  () => morph.validate(g, [a, a]),
)
check(
  588,
  () => eq(deform.morph([a], [1], g).positions, elevated.positions),
  () => eq(deform.morph([], [], g), g),
  () => deform.morph([a], [1], other),
)
const rot = quat.fromAxisAngle(Z, Math.PI / 2)
check(
  604,
  () => eq(deform.translate(X, g).positions, [[2, 0, 0]]),
  () => eq(deform.translate(O, g).positions, [X]),
  () => deform.translate([NaN, 0, 0], g),
)
check(
  605,
  () => near(deform.rotate(O, rot, g).positions[0][1], 1),
  () => near(deform.rotate(X, rot, g).positions[0][0], 1),
  () => deform.rotate(O, [0, 0, 0, 0], g),
)
check(
  606,
  () => eq(deform.scale(O, [2, 1, 1], g).positions, [[2, 0, 0]]),
  () => eq(deform.scale(O, [-1, 1, 1], g).positions, [[-1, 0, 0]]),
  () => deform.scale(O, [0, 1, 1], g),
)
check(
  607,
  () => near(deform.bend(0, Math.PI / 2, 1, g).positions[0][0], 2 / Math.PI),
  () => eq(deform.bend(0, 0, 1, g), g),
  () => deform.bend(0, 1, 0, g),
)
check(
  608,
  () => near(deform.twist(0, Math.PI / 2, diagonal).positions[0][2], 1),
  () => eq(deform.twist(0, 0, g).positions, [X]),
  () => deform.twist(0, Infinity, g),
)
check(
  609,
  () => eq(deform.taper(0, 0.5, diagonal).positions, [[1, 1.5, 0]]),
  () => eq(deform.taper(0, 0, g).positions, [X]),
  () => deform.taper(0, -1, g),
)
check(
  610,
  () => eq(deform.stretch(0, 2, g).positions, [[2, 0, 0]]),
  () => eq(deform.stretch(0, 1, g, true).positions, [X]),
  () => deform.stretch(0, -1, g),
)
check(
  611,
  () => eq(deform.squash(0, 0.25, diagonal, true).positions, [[0.25, 2, 0]]),
  () => eq(deform.squash(0, 1, g).positions, [X]),
  () => deform.squash(0, 0, g),
)
const shear = [...transform.identity()]
shear[1] = 1
check(
  612,
  () => eq(deform.shear(shear, g).positions, [[1, 1, 0]]),
  () => eq(deform.shear(transform.identity(), g).positions, [X]),
  () => deform.shear(transform.scale(O), g),
)
check(
  613,
  () => eq(deform.inflate(1, [Y], g).positions, elevated.positions),
  () => eq(deform.inflate(0, [Y], g).positions, [X]),
  () => deform.inflate(1, [O], g),
)
const field = { offsets: [Y], maximum: 1, space: g.space }
check(
  614,
  () => eq(deform.displace(field, g).positions, elevated.positions),
  () => eq(deform.displace({ ...field, offsets: [O], maximum: 0 }, g).positions, [X]),
  () => deform.displace({ ...field, space: 'wrong' }, g),
)
check(
  615,
  () => eq(deform.noise(42, 0.1, g).positions, deform.noise(42, 0.1, g).positions),
  () => eq(deform.noise(42, 0, g).positions, [X]),
  () => deform.noise(0.5, 1, g),
)
check(
  616,
  () => near(deform.wave(0, 4, g).positions[0][1], 1),
  () => eq(deform.wave(0, 1, g, 0).positions, [X]),
  () => deform.wave(0, 0, g),
)
const profile = { speed: 1, wavelength: 4, amplitude: 1 }
check(
  617,
  () => near(deform.ripple(O, 0, profile, g).positions[0][1], 1),
  () => eq(deform.ripple(X, 0, profile, g).positions, [X]),
  () => deform.ripple(O, 0, { ...profile, wavelength: 0 }, g),
)
const tetra = geometry.create({
  key: 't',
  positions: [O, X, Y, Z],
  corners: [0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3],
})
const moved = deform.translate(Y, tetra)
const graph = { '0': ['1', '2'], '1': ['2', '3'], '2': ['3', '0'], '3': ['0', '1'] }
check(
  618,
  () => near(deform.smooth(graph, 1, tetra).positions[0][0], 1 / 3),
  () => eq(deform.smooth(graph, 0, tetra).positions, tetra.positions),
  () => deform.smooth(graph, -1, tetra),
)
const metric = { adjacency: graph, passes: 3, tolerance: 0 }
check(
  619,
  () => eq(deform.relax(['0'], metric, tetra).positions[0], O),
  () => eq(deform.relax(tetra.pointKeys, metric, tetra).residual, 0),
  () => deform.relax(['z'], metric, tetra),
)
const plane = { origin: O, normal: Y }
check(
  620,
  () => eq(deform.project(plane, Y, elevated).positions, [X]),
  () => eq(deform.project(plane, Y, g).positions, [X]),
  () => deform.project(plane, Z, g),
)
check(
  621,
  () => near(deform.shrinkwrap(tetra, 0.1, g).positions[0][2], -0.1),
  () => eq(deform.shrinkwrap(tetra, 0, g).positions, [X]),
  () => deform.shrinkwrap(g, 0, g),
)
const grid = { origin: O, step: [1, 1, 1], size: [2, 2, 2] as const, offsets: Array(8).fill(Y) }
check(
  622,
  () => eq(deform.lattice(grid, 'trilinear', g).positions, [[1, 1, 0]]),
  () => eq(deform.lattice(grid, 'trilinear', diagonal).positions, [[1, 2, 0]]),
  () => deform.lattice({ ...grid, step: O }, 'trilinear', g),
)
const cage = { rest: tetra, current: moved },
  coordinates = [[0, 1, 0, 0]]
check(
  623,
  () => eq(deform.cage(cage, coordinates, g).positions, elevated.positions),
  () => eq(deform.cage({ ...cage, current: tetra }, coordinates, g).positions, [X]),
  () => deform.cage(cage, [[0, 0, 0, 0]], g),
)
check(
  624,
  () => eq(deform.spline([O, Y], X, g).positions, [Y]),
  () => eq(deform.spline([O, X], Y, g).positions, [X]),
  () => deform.spline([O, O], X, g),
)
const bind = { rest: tetra, anchors: [geometry.anchor(0, [1, 0, 0], 0, tetra)], geometry: g }
check(
  625,
  () => eq(deform.wrap(moved, bind, g).positions, elevated.positions),
  () => eq(deform.wrap(tetra, bind, g).positions, [X]),
  () => deform.wrap(tetra, { ...bind, anchors: [] }, g),
)
check(
  626,
  () => near(deform.deltaMush(tetra, graph, 1, moved).positions[0][1], 1),
  () => eq(deform.deltaMush(tetra, graph, 0, tetra).positions, tetra.positions),
  () => deform.deltaMush(tetra, graph, 1, g),
)
check(
  627,
  () => near(deform.preserveVolume('all', 1, tetra).volumeResidual, 0),
  () => near(deform.preserveVolume('all', 1 / 6, tetra).volumeResidual, 0),
  () => deform.preserveVolume('all', 1, g),
)
const fix = morph.corrective('f', a)
check(
  628,
  () => eq(deform.corrective([fix], { f: 1 }, g).positions, elevated.positions),
  () => eq(deform.corrective([], {}, g), g),
  () => deform.corrective([fix, fix], { f: 1 }, g),
)
check(
  1040,
  () => eq(deform.bounds(tetra).max, [1, 1, 1]),
  () => eq(deform.bounds(g).min, [X][0]),
  () => deform.bounds({ positions: [[NaN, 0, 0]] }),
)
