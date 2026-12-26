import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bounces, own } from './lighting-bounce.scene'
import { rays } from './lighting-probe.scene'
import { glow, least, most, probeAt } from './lighting-room.world'
import { backends, capture, texel } from './lighting.kit'

const fract = (v: number) => v - Math.floor(v)
/** The rays that the scene asks for. */
const ray = (i: number) => {
  const a = [0.8191725, 0.6710436, 0.5497005].map((step) => fract(0.5 + i * step))
  const [u, v] = [0.7548777, 0.5698403].map((step) => fract(0.5 + i * step))
  const z = 2 * u - 1
  const r = Math.sqrt(1 - z * z)
  return {
    p: [-3.5 + 7 * a[0], 0.5 + 3 * a[1], -2.5 + 5 * a[2]],
    d: [r * Math.cos(2 * Math.PI * v), z, r * Math.sin(2 * Math.PI * v)],
  }
}
/** The wall that a ray meets, from 0 to 5, and how near to an edge of it, m. */
function wallAt(p: readonly number[], d: readonly number[]) {
  const ways = d.map((v, k) => ((v > 0 ? most[k] : least[k]) - p[k]) / v)
  const t = Math.min(...ways)
  const axis = ways.indexOf(t)
  const hit = p.map((v, k) => v + d[k] * t)
  const edge = Math.min(...hit.flatMap((v, k) => (k === axis ? [] : [v - least[k], most[k] - v])))
  return { wall: axis * 2 + (d[axis] > 0 ? 1 : 0), edge }
}

for (const backend of backends) {
  test(`a probe shows each place of a room the wall that lies there on ${backend}`, async () => {
    const [found] = await capture('lighting-probe', backend, ['test.rays'], 4)
    let [checked, moved] = [0, 0]
    for (let i = 0; i < rays; i++) {
      const { p, d } = ray(i)
      const { wall, edge } = wallAt(p, d)
      // A texel of the capture is up to 0.1 m wide on the walls.
      // The ends of the walls stand 0.2 m beyond the opening, which hides up to half a metre of it.
      if (edge < (wall === 5 ? 0.8 : 0.2)) continue
      checked++
      if (wallAt(probeAt, d).wall !== wall) moved++
      const light = texel(found, i, 0)
      const wanted = wall === 5 ? [0, 0, 0, 0] : [...glow[wall], 1]
      wanted.forEach((value, c) =>
        assert.ok(
          Math.abs(light[c] - value) <= 0.02 * Math.max(value, 1),
          `ray ${i}: ${light} is not ${wanted}`,
        ),
      )
    }
    // The correction for the box matters for some of the rays.
    assert.ok(checked > 40 && moved > 8, `${checked} rays, ${moved} moved`)
  })

  test(`a white room fills with the light of its walls, bounce by bounce, on ${backend}`, async () => {
    const [found] = await capture('lighting-bounce', backend, ['test.rays'], 2 * bounces + 2)
    for (let i = 0; i < rays; i++) {
      const [mirror, diffuse] = [texel(found, i, 0), texel(found, i, 1)]
      // White walls send back all of it, so every capture adds the same amount.
      assert.ok(Math.abs(mirror[0] / (own * bounces) - 1) < 0.03, `luminance ${mirror}`)
      assert.ok(Math.abs(diffuse[1] / (Math.PI * own * bounces) - 1) < 0.03, `irradiance ${diffuse}`)
      assert.ok(mirror[3] > 0.999 && diffuse[3] > 0.98, `no sky: ${mirror[3]} ${diffuse[3]}`)
    }
  })
}
