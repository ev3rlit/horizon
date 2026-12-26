import assert from 'node:assert/strict'
import { test } from 'node:test'
import { difference, type Picture } from '../../tools/images'
import { statistics } from '../../src/features/material/shaders/noise'
import * as reference from '../material-reference'
import { captureScene } from './material.kit'
import {
  amounts,
  columns,
  height,
  middle,
  names,
  other,
  placeOf,
  plain,
  resolution,
  rows,
  tilt,
} from './material-surfaces.scene'

type Vec = readonly number[]
const dot = (a: Vec, b: Vec) => a.reduce((sum, v, i) => sum + v * b[i], 0)
const unit = (v: Vec) => v.map((c) => c / Math.hypot(...v))
const mix = (a: number, b: number, t: number) => a + (b - a) * t
const saturate = (v: number) => Math.min(1, Math.max(0, v))
const smooth = (t: number) => t * t * (3 - 2 * t)

const ids = ['gbuffer.albedo', 'gbuffer.normal', 'gbuffer.material', 'scene.color'] as const
type Shots = Record<(typeof ids)[number], Picture>
type Seen = Readonly<{
  color: Vec
  occlusion: number
  normal: Vec
  roughness: number
  metallic: number
  model: number
  parameter: number
  wetness: number
  reactive: number
  light: Vec
}>
/** What the G-buffer holds at a place of a tile, metres from its middle. */
function seen(shots: Shots, name: string, dx = 0, dz = 0): Seen {
  const [px, pz] = placeOf(name)
  const at = [px + dx + columns / 2, pz + dz + rows / 2].map((v) => Math.floor(v * resolution))
  const read = (id: (typeof ids)[number]) => {
    const { data, channels, width } = shots[id]
    const from = (at[1] * width + at[0]) * channels
    return [...data.slice(from, from + channels)]
  }
  const [color, normal, material] = [read(ids[0]), read(ids[1]), read(ids[2])]
  const [x, y] = normal
  const z = 1 - Math.abs(x) - Math.abs(y)
  const t = Math.max(-z, 0)
  return {
    color: color.slice(0, 3),
    occlusion: color[3],
    normal: unit([x - (x >= 0 ? t : -t), y - (y >= 0 ? t : -t), z]),
    roughness: normal[2],
    metallic: normal[3],
    model: Math.round(material[0] * 255),
    parameter: material[1],
    wetness: material[2],
    reactive: material[3],
    light: read(ids[3]).slice(0, 3),
  }
}
/** Middle of the pixel in which a place lies. */
const center = (v: number) => (Math.floor(v * resolution) + 0.5) / resolution

function near(name: string, got: number | Vec, wanted: number | Vec, tolerance = 0.005) {
  const [a, b] = [[got].flat(), [wanted].flat()] as number[][]
  assert.ok(
    a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= tolerance),
    `${name}: ${a.map((v) => v.toFixed(4))} instead of ${b.map((v) => v.toFixed(4))}`,
  )
}
const up = [0, 1, 0]
const isPlain = (name: string, at: Seen) => {
  near(`${name} color`, at.color, plain.color)
  near(`${name} rest`, [at.roughness, at.metallic, at.occlusion], [0.4, 0, 0.8])
  near(`${name} light`, at.light, [0, 0, 0])
}

const shots = new Map<string, Promise<Shots>>()
const shoot = (backend: 'webgpu' | 'webgl2') => {
  const known = shots.get(backend) ?? (captureScene('material-surfaces', backend, ids) as Promise<Shots>)
  shots.set(backend, known)
  return known
}

for (const backend of ['webgpu', 'webgl2'] as const) {
  test(`a layer shows by its share, meets the relief below and can be a layer again (${backend})`, async () => {
    const all = await shoot(backend)
    const at = (name: string) => seen(all, name)
    for (const name of ['base', 'none', 'low', 'nested', 'bare', 'steep', 'kept'])
      isPlain(name, at(name))
    for (const name of ['top', 'whole']) {
      const s = at(name)
      near(`${name} color`, s.color, other.color)
      near(`${name} rest`, [s.roughness, s.metallic, s.occlusion], [0.8, 1, 0.4])
      near(`${name} light`, s.light, [100, 200, 300], 0.3)
    }
    // The height blend on its own: relief 0.3 of 0.1 m below, 0.6 of 0.05 m on top.
    const hold = (0.3 * 0.1 + 0.4 * 0.05) / 0.15
    const w = smooth(saturate((0.5 * 1.5 - hold) / 0.5))
    const half = at('half')
    near(
      'half color',
      half.color,
      plain.color.map((v, i) => mix(v, other.color[i], w)),
    )
    near('half roughness', half.roughness ** 4, mix(0.4 ** 4, 0.8 ** 4, w))
    near('half rest', [half.metallic, half.occlusion], [w, mix(0.8, 0.4, w)])
    near(
      'half light',
      half.light,
      [100, 200, 300].map((v) => v * w),
      0.5,
    )
  })

  test(`relief, details and objects turn the normal as geometry does (${backend})`, async () => {
    const all = await shoot(backend)
    const normal = (name: string, dx = 0, dz = 0) => seen(all, name, dx, dz).normal
    const [n1, n2] = [unit([-0.3, 1, 0]), unit([0, 1, -0.5])]
    // The detail in the frame of the slope below, which is a turn about z here.
    const along = [n1[1], -n1[0], 0]
    const laid = [0, 1, 2].map((i) => along[i] * n2[0] + n1[i] * n2[1] + [0, 0, 1][i] * n2[2])
    for (const [dx, dz] of [
      [0, 0],
      [-0.4, 0.3],
      [0.4, -0.4],
    ]) {
      near('sloped', normal('sloped', dx, dz), n1)
      // A quarter turn about y takes x to -z.
      near('turned', normal('turned', dx, dz), unit([0, 1, 0.3]))
      near('detail', normal('detail', dx, dz), laid)
      near('followed', normal('followed', dx, dz), laid)
      near('buried', normal('buried', dx, dz), n2)
      near('added', normal('added', dx, dz), unit([-0.3, 1, -0.5]))
    }
  })

  test(`water and whatever settles follow the state of the environment (${backend})`, async () => {
    const all = await shoot(backend)
    const wet = (c: number, hold: number) => (c * (1 - hold)) / (1 - hold * c)
    const damp = seen(all, 'damp')
    const soaked = amounts.wetness * 2
    near(
      'damp color',
      damp.color,
      plain.color.map((c) => wet(c, 0.47 * 0.8 * soaked)),
    )
    near('damp', [damp.roughness, damp.wetness], [mix(0.4, 0.35, soaked * 0.9), 0.25])
    const flooded = seen(all, 'flooded', 0.3, 0)
    near('flooded normal', flooded.normal, up)
    near('flooded', [flooded.roughness, flooded.occlusion, flooded.wetness], [0.04, 1, 1])
    // The porosity follows from a roughness of 0.4: 0.2.
    near(
      'flooded color',
      flooded.color,
      plain.color.map((c) => wet(c, 0.47 * 0.2)),
    )
    const settled = seen(all, 'settled')
    near('settled color', settled.color, other.color)
    near('settled normal', settled.normal, unit([-0.09, 1, 0]))
  })

  test(`shading models, coverage and the row of a surface reach the G-buffer (${backend})`, async () => {
    const all = await shoot(backend)
    const at = (name: string) => seen(all, name)
    const model = (name: string) => [at(name).model, Math.round(at(name).parameter * 255)]
    assert.deepEqual(model('base'), [0, 0])
    assert.deepEqual(model('coat'), [1, 9 * 16 + 3])
    // Grooves along x, the axis of a normal that points up, at the third of four strengths.
    assert.deepEqual(model('grooves'), [2, 2 * 64])
    assert.deepEqual(model('scatter'), [3, Math.round(0.45 * 255)])
    assert.deepEqual(model('thin'), [4, Math.round(0.72 * 255)])
    near(
      'reactive',
      [at('reactive').reactive, at('reactive').roughness, at('reactive').metallic],
      [0.5, 0.9, 0.3],
    )
    // Cut out, and drawn by nobody because it is transparent.
    for (const name of ['cut', 'clear']) near(name, at(name).color, [0, 0, 0], 0)
    near('lit', at('lit').light, [10, 20, 40], 0.05)
    near(
      'extra',
      [at('extra').roughness, at('extra').metallic, ...at('extra').color],
      [0.35, 0.65, 0.1, 0.2, 0.3],
    )
    for (const [dx, dz] of [
      [0.1, 0.2],
      [0.35, -0.3],
    ]) {
      const [table, composed] = [seen(all, 'table', dx, dz), seen(all, 'composed', dx, dz)]
      const [u, v] = [center(dx), center(dz)].map((c) => (c + 0.47) / 0.94)
      near('table', [table.roughness, table.metallic], [0.6 * u, 0.25 * v])
      near('table normal', table.normal, unit([tilt / 2, 1, 0]))
      near('table color', table.color, [0.5, 0.25, 0.125])
      for (const key of ['color', 'normal', 'roughness', 'metallic', 'occlusion'] as const)
        near(`composed ${key}`, composed[key], table[key])
    }
  })

  test(`every mapping samples the right place and tilts normals along its own axes (${backend})`, async () => {
    const all = await shoot(backend)
    const uv = (name: string, dx: number, dz: number) => {
      const s = seen(all, name, dx, dz)
      return [s.roughness, s.metallic]
    }
    // Repeats of the texture: the seam between 1 and 0 is no difference.
    const apart = (a: number, b: number) => Math.abs(((a - b + 1.5) % 1) - 0.5)
    const spots = [-0.4, -0.23, 0.11, 0.3, 0.42].flatMap((a) => [-0.35, 0.13, 0.4].map((b) => [a, b]))
    assert.equal(middle[0] + placeOf('planar')[0], 1024)
    for (const [dx, dz] of spots) {
      const [cx, cz] = [center(dx), center(dz)]
      const own = [cx, cz].map((v) => ((v + 0.47) / 0.94) * 0.8)
      near('uv', uv('uv', dx, dz), [own[0] + 0.1, own[1] + 0.05])
      for (const name of ['planar', 'up']) {
        const [px, pz] = placeOf(name)
        const wanted = [middle[0] + px + cx, middle[2] + pz + cz].map((v) => (v / 2) % 1)
        const got = uv(name, dx, dz)
        got.forEach((v, i) => {
          // A texel next to the seam blends both ends of the ramp.
          if (Math.abs(((wanted[i] + 1.5) % 1) - 0.5) < 0.01) return
          assert.ok(apart(v, wanted[i]) < 0.005, `${name} ${dx} ${dz}: ${got} instead of ${wanted}`)
        })
        near(name, seen(all, name, dx, dz).normal, unit([tilt, 1, 0]))
      }
    }
    // Walls. u grows to the right of whoever faces them, v downwards.
    const [s, c] = [Math.sin((55 * Math.PI) / 180), Math.cos((55 * Math.PI) / 180)]
    const walls = {
      east: { normal: [s, c, 0], right: [0, 0, -1], out: [1, 0] },
      west: { normal: [-s, c, 0], right: [0, 0, 1], out: [-1, 0] },
      south: { normal: [0, c, s], right: [1, 0, 0], out: [0, 1] },
      north: { normal: [0, c, -s], right: [-1, 0, 0], out: [0, -1] },
    }
    const step = 0.125
    for (const [name, wall] of Object.entries(walls)) {
      near(
        `${name} normal`,
        seen(all, name).normal,
        unit(wall.normal.map((v, i) => v + tilt * wall.right[i])),
        0.01,
      )
      const change = (i: number, [dx, dz]: Vec) => {
        const [a, b] = [uv(name, -dx * step, -dz * step)[i], uv(name, dx * step, dz * step)[i]]
        return (((b - a + 1.5) % 1) - 0.5) / (2 * step)
      }
      // Seen from above, a metre outwards goes down by tan 55 degrees, and what lies lower
      // moves towards the middle of the picture.
      const away = dot(placeOf(name), wall.out)
      near(`${name} u`, change(0, [wall.right[0], wall.right[2]]), 0.5, 0.03)
      near(`${name} v`, change(1, wall.out), (0.5 * s) / (c - (away * s) / height), 0.03)
    }
  })

  test(`stochastic patches hide the repetition without seams (${backend})`, async () => {
    const all = await shoot(backend)
    const cells = Array.from({ length: 56 }, (_, i) => (i - 28 + 0.5) / resolution)
    const values = (name: string) =>
      cells.map((dz) => cells.map((dx) => seen(all, name, dx, dz).roughness))
    assert.equal(middle[0] + placeOf('scattered')[0], 1024)
    const numbers = (['repeated', 'scattered'] as const).map((name) => {
      const v = values(name)
      const flat = v.flat()
      const mean = flat.reduce((a, b) => a + b) / flat.length
      let [same, power, jump] = [0, 0, 0]
      for (const row of v)
        for (let i = 0; i + 32 < row.length; i++) {
          // One repeat of the texture is 32 pixels.
          same += (row[i] - mean) * (row[i + 32] - mean)
          power += (row[i] - mean) ** 2
          jump = Math.max(jump, Math.abs(row[i + 1] - row[i]))
        }
      return { mean, repeats: same / power, jump, deviation: Math.sqrt(power / 56 / 24) }
    })
    const [plainly, hidden] = numbers
    const text = JSON.stringify(numbers)
    assert.ok(plainly.repeats > 0.97 && Math.abs(hidden.repeats) < 0.35, text)
    assert.ok(Math.abs(hidden.mean - 0.5) < 0.04 && hidden.deviation > 0.6 * plainly.deviation, text)
    // The steepest place of the texture changes by 0.079 per pixel, a border between patches by up to 0.15.
    assert.ok(hidden.jump < 0.3, text)
  })

  test(`parallax finds where the line of sight meets the relief (${backend})`, async () => {
    const all = await shoot(backend)
    for (const name of ['parallax', 'slanted'])
      for (const [dx, dz] of [
        [0, 0],
        [-0.3, 0.2],
        [0.3, -0.3],
      ]) {
        const place = [center(dx), center(dz)]
        const eye = placeOf(name)
        const start = place.map((v) => ((v + 0.47) / 0.94) * 0.6 + 0.2)
        // How far uv moves on the way down through the whole depth of 0.2 m.
        const way = place.map((v, i) => (((eye[i] + v) / height) * 0.2 * 0.6) / 0.94)
        // The height is 0.5 everywhere, or u.
        const t = name === 'parallax' ? 0.5 : (1 - start[0]) / (1 + way[0])
        const s = seen(all, name, dx, dz)
        near(
          `${name} ${dx} ${dz}`,
          [s.roughness, s.metallic],
          [start[0] + way[0] * t, start[1] + way[1] * t],
          0.003,
        )
        assert.ok(Math.hypot(...way) * t > 0.006, 'The shift is larger than the tolerance')
      }
  })

  test(`relief below the size of a pixel becomes roughness (${backend})`, async () => {
    const all = await shoot(backend)
    let sum = 0
    const count = 4000
    for (let i = 0; i < count; i++) {
      const p = [i * 0.731, i * 0.417 + 3, i * 0.293 + 7]
      const g = reference.gradientOf((q: Vec) => reference.simplexNoise(q, 0), p)
      sum += dot(g, g) / count
    }
    // Two of three directions lie along the surface; the grid of simplex noise is 1.7 times wider.
    const perMetre = (statistics.scale.simplex * 0.5 * 0.0004) / (0.002 * 1.7)
    const wanted = (0.3 ** 4 + (2 / 3) * sum * perMetre ** 2) ** 0.25
    const s = seen(all, 'unresolved')
    assert.ok(wanted > 0.33, `${wanted}`)
    near('roughness', s.roughness, wanted, 0.02)
    near('normal', s.normal, up)
  })
}

test('both backends show the same surfaces', async () => {
  const [a, b] = await Promise.all([shoot('webgpu'), shoot('webgl2')])
  for (const id of ids) {
    const { p99, mean } = difference(a[id], b[id])
    assert.ok(p99 < 0.005 && mean < 0.002, `${id}: ${p99}, ${mean}`)
  }
  assert.ok(names.length > 40)
})
