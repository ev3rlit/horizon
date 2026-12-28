// Independent 02 checks for the fixed Red Mesa design specimen. No world loader or vehicle runtime.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { projectDigest } from '../../../../packages/engine/src/authoring.js'
import { executionOrder } from '../../../../packages/engine/src/composition/index.js'
import { compile, curve, execute } from '../../../../packages/engine/src/operation/index.js'
import { EngineFault, type Result } from '../../../../packages/engine/src/result.js'

function read<T>(r: Result<T>) {
  if (!r.ok) throw new EngineFault(r.error)
  return r.value
}
const round = (x: number) => Number(x.toFixed(9))
const input = JSON.parse(readFileSync(new URL('red-mesa.world.json', import.meta.url), 'utf8'))
type Node = { id: string; op: string; read: Record<string, string> }
type Anchor = { id: string; xyz: number[]; offsetM?: number }
const links: Record<string, [string, Record<string, string>]> = {
  'relief@1': ['Relief', {}],
  'erode@1': ['Land', { relief: 'Relief' }],
  'align@1': ['Road', { land: 'Land' }],
  'parcel@1': ['Parcel', { land: 'Land', road: 'Road' }],
  'grade@1': ['Ground', { land: 'Land', road: 'Road', parcel: 'Parcel' }],
  'build@1': ['Buildings', { parcel: 'Parcel', ground: 'Ground' }],
  'distribute@1': ['Sites', { ground: 'Ground', parcel: 'Parcel', road: 'Road' }],
  'tiles@1': ['Landscape', { ground: 'Ground', buildings: 'Buildings', sites: 'Sites' }],
  'rig@1': ['Rig', {}],
  'daylight@1': ['Sky', {}],
  'drive@1': ['Drive', { terrain: 'Landscape', vehicle: 'Rig', sky: 'Sky' }],
}
function checkLinks(nodes: Node[]) {
  const graph = new Map(nodes.map((n) => [n.id, Object.values(n.read)]))
  assert.equal(graph.size, nodes.length, 'duplicate')
  const order = executionOrder(graph)
  const products = new Map<string, string>()
  for (const id of order) {
    const n = nodes.find((n) => n.id === id)!
    assert.ok(Object.hasOwn(links, n.op), 'unknown work')
    const [output, required] = links[n.op]
    const received = Object.fromEntries(
      Object.entries(n.read).map(([slot, key]) => [slot, products.get(key)]),
    )
    assert.deepEqual(received, required, 'input type')
    products.set(id, output)
  }
  assert.equal(products.get(input.emit), 'Drive')
  return order
}
assert.equal(input.version, 1)
assert.equal(input.kind, 'procedural-world')
assert.equal(input.seed, 731)
const model = readFileSync(
  new URL('../../../../examples/procedural-modeling/pickup/talus.model.json', import.meta.url),
  'utf8',
)
assert.equal(input.assets.truck.digest, projectDigest(model))
const order = checkLinks(input.nodes)
const altered = (key: string, read: Record<string, string>) =>
  input.nodes.map((n: Node) => (n.id === key ? { ...n, read } : n))
assert.throws(() => checkLinks([...input.nodes, input.nodes[0]]), /duplicate/)
assert.throws(() => checkLinks(altered('main', { land: 'missing' })), /missing/)
assert.throws(() => checkLinks(altered('main', { land: 'finished' })), /main|finished/)
assert.throws(() => checkLinks(altered('main', { land: 'light' })), /input type/)

const route = input.nodes.find((n: Node) => n.id === 'main').args
const anchors: Anchor[] = route.anchors
assert.equal(new Set(anchors.map((a) => a.id)).size, 13)
const index = anchors.findIndex((a) => a.id === 'bend-01')
assert.equal(anchors[index].offsetM, 0)
// Analytic controls for one route family. Engine quadrature and a chord sum are separate measurements.
const sub = (a: number[], b: number[]) => a.map((v, k) => v - b[k])
const horiz = (v: number[]) => Math.hypot(v[0], v[2])
function spans(offsetM: number, shelfX: number) {
  const p = anchors.map((a) => a.xyz.slice())
  p[anchors.findIndex((a) => a.id === 'shelf')][0] = shelfX
  const delta = sub(p[index + 1], p[index - 1])
  p[index][0] -= (offsetM * delta[2]) / horiz(delta)
  p[index][2] += (offsetM * delta[0]) / horiz(delta)
  const h = p.slice(1).map((b, i) => horiz(sub(b, p[i])))
  const d = p.map((_, i) =>
    sub(p[Math.min(i + 1, p.length - 1)], p[Math.max(i - 1, 0)]).map(
      (v) => v / ((h[i - 1] ?? 0) + (h[i] ?? 0)),
    ),
  )
  let grade = 0,
    curvature = 0,
    chords = 0
  const lengths = p.slice(1).map((b, i) => {
    const a = p[i]
    const c = a.map((v, k) => v + (d[i][k] * h[i]) / 3)
    const e = b.map((v, k) => v - (d[i + 1][k] * h[i]) / 3)
    const plan = read(compile(curve.length(curve.cubicBezier(a, c, e, b))))
    let last = a
    for (let j = 0; j <= 1024; j++) {
      const t = j / 1024,
        u = 1 - t
      const point = a.map(
        (v, k) => u ** 3 * v + 3 * u * u * t * c[k] + 3 * u * t * t * e[k] + t ** 3 * b[k],
      )
      const velocity = a.map(
        (v, k) => 3 * (u * u * (c[k] - v) + 2 * u * t * (e[k] - c[k]) + t * t * (b[k] - e[k])),
      )
      const accel = a.map((v, k) => 6 * (u * (e[k] - 2 * c[k] + v) + t * (b[k] - 2 * e[k] + c[k])))
      grade = Math.max(grade, Math.abs(velocity[1]) / horiz(velocity))
      curvature = Math.max(
        curvature,
        Math.abs(velocity[0] * accel[2] - velocity[2] * accel[0]) / horiz(velocity) ** 3,
      )
      chords += Math.hypot(...sub(point, last))
      last = point
    }
    return read(execute(plan, {}))
  })
  const length = lengths.reduce((a, b) => a + b, 0)
  assert.ok(Math.abs(length - chords) < 0.001)
  return {
    lengths,
    summary: {
      lengthM: round(length),
      chordsM: round(chords),
      sampledMaxGrade: round(grade),
      sampledMinRadiusM: round(1 / curvature),
    },
  }
}
const base = spans(0, -52),
  bend = spans(12, -52),
  other = spans(0, -60)
const affected = anchors
  .slice(0, -1)
  .filter((_, i) => base.lengths[i] !== bend.lengths[i])
  .map((a) => a.id)
assert.deepEqual(affected, ['wash', 'rise', 'bend-01', 'rock'])
assert.ok(Math.abs(bend.summary.lengthM - base.summary.lengthM) > 0.001)
// The entire rectangular footprint has to be on the right of the view wedge, not just its centre.
const yard = input.nodes.find((n: Node) => n.id === 'yard').args
const buildings = input.nodes.find((n: Node) => n.id === 'facades').args.buildings
const crest = anchors.find((a) => a.id === route.reserve.from)!.xyz
const bearing = (x: number, z: number) => (Math.atan2(x - crest[0], crest[2] - z) * 180) / Math.PI
const [tx, tz] = route.reserve.towardXZ
const viewLimit = bearing(tx, tz) + route.reserve.halfAngleDeg
const [cx, cz] = yard.court.centerXZ
assert.equal(route.access.to[0], yard.minXZ[0])
assert.equal(route.access.to[1], yard.padY)
assert.equal(route.access.to[2], cz)
assert.ok(
  Math.min(cx - yard.minXZ[0], yard.maxXZ[0] - cx, cz - yard.minXZ[1], yard.maxXZ[1] - cz) >=
    yard.court.radiusM,
)
let clearance = Infinity,
  angle = Infinity
for (const b of buildings) {
  const [x, z] = b.minXZ,
    [dx, dz] = b.sizeXZ
  assert.ok(x >= yard.minXZ[0] + yard.setbackM && z >= yard.minXZ[1] + yard.setbackM)
  assert.ok(x + dx <= yard.maxXZ[0] - yard.setbackM && z + dz <= yard.maxXZ[1] - yard.setbackM)
  assert.equal(Math.floor(dz / b.bayM), 4)
  for (const vx of [x, x + dx])
    for (const vz of [z, z + dz]) angle = Math.min(angle, bearing(vx, vz) - viewLimit)
  clearance = Math.min(
    clearance,
    Math.hypot(Math.max(x - cx, 0, cx - x - dx), Math.max(z - cz, 0, cz - z - dz)) - yard.court.radiusM,
  )
}
assert.ok(buildings[0].minXZ[1] + buildings[0].sizeXZ[1] < buildings[1].minXZ[1])
assert.ok(angle > 0 && clearance > 0)
const oldAngle = bearing(238, 234) - viewLimit
assert.ok(oldAngle < 0)
const math = [3.4, 3.9].map((wheelbaseM) => {
  const frontAngle = Math.atan(3.4 / 12)
  const radius = wheelbaseM / Math.tan(frontAngle)
  return {
    wheelbaseM,
    turnM: round(radius),
    frontM: round(Math.hypot(radius, wheelbaseM)),
    insideRad: round(Math.atan(wheelbaseM / (radius - 0.8337))),
    outsideRad: round(Math.atan(wheelbaseM / (radius + 0.8337))),
  }
})
// A closed form for four equal circular arcs on a flat road, independent of tick integration.
const tape = JSON.parse(readFileSync(new URL('drive-input.json', import.meta.url), 'utf8'))
type DriveEvent = {
  step: number
  seq: number
  steerRad: number
  throttle: number
  brake: number
  gear: string
}
const events: DriveEvent[] = tape.commands
assert.deepEqual([tape.rateHz, tape.steps, tape.initialMps], [120, 1440, 15])
assert.deepEqual(
  events.map((e) => e.step),
  [1, 241, 349, 457, 601, 709, 817, 1081, 1201],
)
const steering = Math.atan(3.4 / 120)
for (const [i, e] of events.entries()) {
  assert.deepEqual([e.seq, e.gear, e.throttle, e.brake], [i + 1, 'forward', 0, i === 7 ? 0.5 : 0])
  assert.ok(Math.abs(e.steerRad - [0, 1, -1, 0, -1, 1, 0, 0, 0][i] * steering) < 1e-14)
}
const arcSeconds = (events[2].step - events[1].step) / tape.rateHz
const approach = tape.initialMps * arcSeconds
const r = 3.4 / Math.tan(steering)
const before = (events[7].step - 1) / tape.rateHz
const brake = (events[8].step - events[7].step) / tape.rateHz
const after = tape.steps / tape.rateHz - before - brake
const endSpeed = tape.initialMps - 6 * events[7].brake * brake
const forwardM =
  tape.initialMps * (before - 4 * arcSeconds) +
  4 * r * Math.sin(approach / r) +
  ((tape.initialMps + endSpeed) * brake) / 2 +
  endSpeed * after
const y = 2 * r * (1 - Math.cos(approach / r))
assert.ok(1.8 + y + 0.8337 > route.laneM && 1.8 + y - 0.8337 < route.laneM)
console.log(
  JSON.stringify(
    {
      order,
      negativeChecks: 4,
      yard: {
        viewClearanceDeg: round(angle),
        oldViewClearanceDeg: round(oldAngle),
        courtClearanceM: round(clearance),
      },
      route: {
        base: base.summary,
        bend: bend.summary,
        other: other.summary,
        affected,
        deltaM: round(bend.summary.lengthM - base.summary.lengthM),
      },
      flat: {
        turns: math,
        finalSpeedMps: endSpeed,
        forwardM: round(forwardM),
        rightShiftM: round(y),
        rightWheelAtM: round(1.8 + y + 0.8337),
      },
    },
    null,
    2,
  ),
)
