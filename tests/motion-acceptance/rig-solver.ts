import assert from 'node:assert/strict'
import { solver } from 'everlight-engine/solver'
import { constraint } from 'everlight-engine/constraints'
import { transform } from 'everlight-engine/spatial'
import { kinematics } from '@everlight/kinematics'
import { pose } from '@everlight/pose'
import { skeleton } from '@everlight/articulation'
import { check } from './check.js'
import { x, y, z, zero, xy, base, placed, keys, root, raised, near, vector, total } from './rig-data.js'
const goal = constraint.position('hand', 'tip', xy),
  aim = kinematics.chain(keys, [goal])
const ready = solver.initial(base, aim)
const hip = solver.variable('hip', 'tx', { frame: 'root' })
const local = constraint.position('move', 'root', x)
const axis = solver.variable('a', 'scalar', { min: 0, max: 2 })
const pin = constraint.scalar('pin', 'a', 1)
const p = solver.define('World', { variables: [axis], rules: [pin] })
const solved = solver.solve(solver.leastSquares(), p)
const impossible = solver.solve(
  solver.leastSquares(),
  solver.define('World', {
    variables: [axis],
    rules: [constraint.hard(pin), constraint.hard(constraint.scalar('other', 'a', 0))],
  }),
)
const points = {
  a: { position: zero, inverseMass: 0 },
  b: { position: [1.2, 0, 0] as const, inverseMass: 1 },
}
const particles = solver.particles('World', points, [constraint.distance('link', 'a', 'b', 1)])
const ring = skeleton.chain('k', 4, x, skeleton.define('Body', [root]), 'root')
const ringKeys = ['root', 'k0', 'k1', 'k2', 'k3']
const closeSpline = () =>
  kinematics.spline(ringKeys, [zero, x, xy, y, zero], z, pose.rest(ring), { closed: true })
const closed = () => {
  const solution = solver.solve(solver.jacobian(), closeSpline())
  assert.equal(solution.status, 'converged')
  const g = pose.forward(solution.value)
  vector(g.globals.root, g.globals.k3)
}
check(
  318,
  () => vector(transform.applyPoint(kinematics.forward(raised).globals.tip, zero), xy),
  () => vector(transform.applyPoint(kinematics.forward(base).globals.root, zero), zero),
  () => kinematics.forward({ ...base, locals: {} }),
)
check(
  319,
  () => assert.equal(kinematics.inverse(ready, solver.analytical()).status, 'converged'),
  () => assert.equal(kinematics.inverse(solver.initial(raised, aim), solver.ccd()).iterations, 0),
  () => kinematics.inverse(ready, solver.pbd(1)),
)
check(
  320,
  () => assert.equal(kinematics.twoBone(keys, z).end, 'tip'),
  () => assert.equal(kinematics.twoBone(keys, x).keys.length, 3),
  () => kinematics.twoBone(keys, zero),
)
check(
  321,
  () => assert.equal(kinematics.chain(keys, [goal]).rules[0].id, 'hand'),
  () => assert.equal(kinematics.chain(['mid', 'tip'], [goal]).rules.length, 1),
  () => kinematics.chain(['tip', 'root'], [goal]),
)
check(
  322,
  () => assert.equal(kinematics.fullBody([hip], [local, goal]).variables.length, 1),
  () => assert.equal(kinematics.fullBody([], []).rules.length, 0),
  () => kinematics.fullBody([hip, hip], [goal]),
)
check(
  323,
  () =>
    assert.equal(
      solver.solve(solver.jacobian(), kinematics.spline(keys, [zero, x, xy], z, base)).status,
      'converged',
    ),
  closed,
  () => kinematics.spline(keys, [zero, x, x], z, base),
)
check(
  324,
  () => near(kinematics.jacobian(base, [hip], [local]).rows[0][0], 1),
  () => assert.equal(kinematics.jacobian(base, [], [local]).keys.length, 0),
  () => kinematics.jacobian(base, [axis], [local]),
)
check(
  325,
  () => assert.equal(kinematics.endEffector(keys), 'tip'),
  () => assert.equal(kinematics.endEffector(['root', 'mid']), 'mid'),
  () => kinematics.endEffector(['mid', 'mid']),
)
check(
  326,
  () => near(kinematics.reachability(keys, [3, 0, 0], base).residual, 1),
  () => near(kinematics.reachability(keys, zero, base).residual, 0),
  () => kinematics.reachability(['root', 'tip'], x, base),
)
check(
  327,
  () => assert.equal(kinematics.workspace(keys, [base, raised]).resolution, 2),
  () => vector(kinematics.workspace(keys, [raised]).points[0], xy),
  () => kinematics.workspace(keys, []),
)
check(
  328,
  () => vector(kinematics.centerOfMass({ root: 1, tip: 1 }, placed), x),
  () => vector(kinematics.centerOfMass({ root: 1, tip: 0 }, placed), zero),
  () => kinematics.centerOfMass({ root: 0 }, placed),
)
check(
  329,
  () => vector(kinematics.velocity([[1, 2]], [3, 4]), [11]),
  () => vector(kinematics.velocity([[]], []), [0]),
  () => kinematics.velocity([[1]], []),
)
check(
  330,
  () => vector(kinematics.acceleration([[2]], [[1]], [3], [4]), [11]),
  () => vector(kinematics.acceleration([[2]], [[0]], [3], [0]), [0]),
  () => kinematics.acceleration([[1]], [], [1], [1]),
)
check(
  338,
  () => assert.equal(solver.define('Body', { variables: [axis], rules: [pin] }).space, 'Body'),
  () => assert.equal(solver.define('Body', { variables: [], rules: [] }).rules.length, 0),
  () => solver.define('Body', { variables: [axis, axis], rules: [] }),
)
check(
  339,
  () => assert.equal(solver.variable('x', 'tx').dof, 'tx'),
  () => assert.ok(solver.variable('x', 'tx', { min: 0, max: 0 }).fixed),
  () => solver.variable('x', 'tx', { max: -1 }),
)
check(
  340,
  () => near(solver.objective(3, goal).scale, 3),
  () => near(solver.objective(1, goal).scale, 1),
  () => solver.objective(0, goal),
)
check(
  341,
  () => assert.equal(solver.constraints([constraint.limit('l', 'a', 0, 2, 'm')], p).rules.length, 2),
  () => assert.deepEqual(solver.constraints([], p).rules, p.rules),
  () => solver.constraints([pin], p),
)
check(
  342,
  () => near(solver.initial({ a: 1 }, p).seed!.a, 1),
  () => near(solver.initial({ a: 2 }, p).seed!.a, 2),
  () => solver.initial({ a: 3 }, p),
)
check(
  343,
  () => assert.equal(solver.solve(solver.analytical(), ready).status, 'converged'),
  () => assert.equal(solver.solve(solver.analytical(), solver.initial(raised, aim)).iterations, 0),
  () => solver.solve(solver.analytical(), p),
)
check(
  344,
  () => assert.equal(solver.solve(solver.ccd(['mid', 'root']), ready).status, 'converged'),
  () => assert.equal(solver.solve(solver.ccd(), solver.initial(raised, aim)).iterations, 0),
  () => solver.solve(solver.ccd(['root']), ready),
)
check(
  345,
  () => assert.equal(solver.solve(solver.fabrik([1, 1], [0]), ready).status, 'converged'),
  () => assert.equal(solver.solve(solver.fabrik(), solver.initial(raised, aim)).iterations, 0),
  () => solver.solve(solver.fabrik([2, 2]), ready),
)
check(
  346,
  () => near(solver.solve(solver.jacobian(), p).value.a, 1),
  () => near(solver.solve(solver.jacobian(1, 0), p).value.a, 1),
  () => solver.solve(solver.jacobian(0, 0), p),
)
check(
  347,
  () => near(solver.solve(solver.leastSquares(0.01), p).value.a, 1),
  () => near(solver.solve(solver.leastSquares(0), p).value.a, 1),
  () => solver.solve(solver.leastSquares(-1), p),
)
check(
  348,
  () => near(solver.solve(solver.pbd(2), particles).value.b.position[0], 1),
  () => assert.equal(solver.pbd(1).maxIterations, 1),
  () => solver.pbd(0),
)
check(
  349,
  () => near(solver.solve(solver.xpbd(1 / 60, 1 / 3600), particles).value.b.position[0], 1.1),
  () => near(solver.solve(solver.xpbd(1 / 60, 0), particles).value.b.position[0], 1),
  () => solver.xpbd(0, 0),
)
check(
  350,
  () => assert.equal(solver.iterations(4, solver.ccd()).maxIterations, 4),
  () => assert.equal(solver.iterations(32, solver.ccd()).maxIterations, 32),
  () => solver.iterations(33, solver.ccd()),
)
check(
  351,
  () => assert.equal(solver.solve(solver.tolerance({ m: 2 }, solver.leastSquares()), p).iterations, 0),
  () => near(solver.tolerance({ m: 0 }, solver.ccd()).tolerances!.m!, 0),
  () => solver.solve(solver.tolerance({ m: -1 }, solver.leastSquares()), p),
)
check(
  352,
  () => near(solver.damping(0.1, solver.jacobian()).damping, 0.1),
  () => near(solver.damping(0, solver.leastSquares()).damping, 0),
  () => solver.damping(1, solver.ccd()),
)
check(
  353,
  () => near(solver.warmStart(solved.stateNext, p).seed!.a, 1),
  () =>
    assert.equal(
      solver.solve(solver.leastSquares(), solver.warmStart(solved.stateNext, p)).iterations,
      0,
    ),
  () => solver.warmStart({ ...solved.stateNext, dt: 1 }, p),
)
check(
  354,
  () => near(solver.solve(solver.leastSquares(), p).value.a, 1),
  () => assert.equal(solver.solve(solver.leastSquares(), solver.initial({ a: 1 }, p)).iterations, 0),
  () => solver.solve(solver.fabrik(), p),
)
check(
  355,
  () => near(solver.residual('pin', solved).raw, 0),
  () => near(solver.residual('pin', impossible).raw, 1),
  () => solver.residual('lost', solved),
)
check(
  356,
  () => assert.equal(solver.convergence(solved), 'converged'),
  () => assert.equal(solver.convergence(impossible), 'infeasible'),
  total('All solution records carry a terminal status, including infeasible solutions.'),
)
check(
  357,
  () => assert.deepEqual(solver.diagnostics(solved).active, ['pin']),
  () => assert.deepEqual(solver.diagnostics(impossible).conflicts, ['other', 'pin']),
  total('Diagnostic fields are present for every completed solver state.'),
)
