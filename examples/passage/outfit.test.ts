import assert from 'node:assert/strict'
import test from 'node:test'
import { transform, type Mat4, type Vec3 } from 'everlight-engine/spatial'
import { figureInputs, suit } from './outfit'
import { bind, drape, links, span } from './drape'
import { jointKeys, names, sampleTraveller, sides } from './traveller'
import { alongside, startJourney, travel } from './vehicle'
import { atRest } from './walk'

const flat = () => 8
const distance = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])

test('all garment vertices have valid influences and the opaque visor is rigidly attached to the head', () => {
  const { vertices, indices, keys } = suit
  assert.ok(vertices.every(Number.isFinite))
  assert.equal(vertices.length % 16, 0)
  assert.equal(indices.length % 3, 0)
  assert.ok(indices.every((i) => i < vertices.length / 16))
  const head = keys.indexOf('head')
  let lens = 0
  for (let i = 0; i < vertices.length; i += 16) {
    const a = vertices[i + 3],
      b = vertices[i + 7],
      w = vertices[i + 12]
    assert.ok(keys[a] && keys[b] && w >= 0 && w <= 1)
    assert.ok(Math.abs(Math.hypot(vertices[i + 4], vertices[i + 5], vertices[i + 6]) - 1) < 1e-6)
    if (vertices[i + 11] === 4) {
      assert.equal(a, head)
      assert.equal(b, head)
      lens++
    }
  }
  assert.ok(lens > 0)
})

test('a single bind pose resolves every body joint through a transfer, including a reverse seek', () => {
  for (const side of sides) {
    const s = startJourney(flat)
    s.bike.side = side
    Object.assign(s, alongside(s.bike, flat), { yaw: s.bike.yaw })
    const sample = (seat: number) => {
      const motion = { ...s.bike, time: s.time + seat, seat, walk: 0 }
      const p = sampleTraveller(s, motion, flat, motion.time)
      const fitted = figureInputs(p, motion)
      assert.equal(fitted.joints.length, suit.keys.length * 16)
      assert.ok(fitted.joints.every(Number.isFinite))
      for (const key of jointKeys) {
        const index = suit.keys.indexOf(key) * 16
        const skin = fitted.joints.slice(index, index + 16) as unknown as Mat4
        const world = transform.compose(skin, bind[key])
        assert.ok(
          world.every((v, i) => Math.abs(v - p.globals[key][i]) < 1e-6),
          key,
        )
      }
      const cloth = drape(p, motion)
      for (let i = 1; i <= links; i++) {
        const knot = (j: number) => transform.applyPoint(cloth['scarf' + j], [0, 0, 0])
        assert.ok(Math.abs(distance(knot(i), knot(i - 1)) - span) < 1e-6)
      }
      return fitted
    }
    const poses = [0, 0.16, 0.43, 0.58, 0.8, 1]
    const forward = poses.map(sample)
    assert.deepEqual(poses.reverse().map(sample), forward.reverse())
  }
})

test('gloves wrap the sloped handlebar and both soles rest on the footrests in bike space', () => {
  const s = startJourney(flat)
  const motion = { ...s.bike, time: s.time, seat: 1, walk: 0, pitch: 0.19, bank: -0.35, yaw: 2.4 }
  const p = sampleTraveller(s, motion, flat, s.time)
  const cloth = drape(p, motion)
  const chassis = transform.inverse(p.frame)
  for (const side of sides) {
    const k = names(side)
    const palm = transform.compose(chassis, cloth[k.hand + 'Palm'])
    // Sample across the glove against the actual crossbar endpoints in bike.wgsl.
    for (const offset of [-0.037, 0, 0.037]) {
      const [x, y, z] = transform.applyPoint(palm, [offset, -0.023, 0.045])
      const t = (side * x) / 0.391
      assert.ok(t > 0 && t < 1)
      assert.ok(Math.hypot(y - (0.463 + 0.171 * t), z - (-0.72 + 0.141 * t)) < 1e-5)
    }
    const sole = transform.compose(chassis, cloth[k.foot])
    const [x, y, z] = transform.applyPoint(sole, [0, -0.09, 0])
    assert.ok(Math.abs(side * x - 0.255) < 0.139 && Math.abs(z - 0.04) < 0.108)
    assert.ok(Math.abs(y - (-0.174 + 0.032)) < 1e-5)
  }
})

test('scarf stays continuous when accelerating and braking even after an hour of play', () => {
  for (const time of [120, 3600]) {
    const s = startJourney(flat)
    s.time = time
    s.heading = 0
    let last: Vec3 | undefined
    for (let i = 0; i <= 280; i++) {
      travel(s, i < 170 ? { ...atRest, run: true, forward: 1 } : atRest, 1 / 120, flat)
      const cloth = drape(sampleTraveller(s, s.bike, flat, s.time), {
        ...s.bike,
        walk: s.gaitSpeed ?? s.speed,
        time: s.time,
      })
      const tail = transform.applyPoint(cloth['scarf' + links], [0, 0, 0])
      if (last)
        assert.ok(distance(last, tail) < 0.085, `scarf tip moved ${distance(last, tail)} m at ${s.time}`)
      last = tail
    }
  }
})
