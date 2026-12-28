import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { receiverVolume } from './receivers'
import { vantage } from './camera'
import { survey } from './land'
import { meadow, mulchLayer } from './planting'
import { area, batch } from './ribbons'
import { selectCells } from './patches'
import { bedDraw, drift } from './bed'

const land = survey(meadow.seed)

test('a clear sightline above the ground keeps the unseen litter as casters, crouching reveals it', () => {
  const eye = vantage(1)
  const old = selectCells(mulchLayer, eye, land)
  const standing = bedDraw(land, eye, old)
  assert.equal(standing.visible, 0)
  assert.ok(standing.cast > 0 && standing.cast < old.cast)
  const low = { ...eye, height: 0.42, pitch: -0.3 }
  const crouched = bedDraw(land, low, selectCells(mulchLayer, low, land))
  assert.ok(crouched.visible > 0 && crouched.visible < crouched.cast)
  assert.deepEqual(bedDraw(land, eye, { ...old, cast: area }), {
    ...old,
    cast: area,
    visible: (old.data.length * area) / 4,
  })
})

test('projection of short stems remains conservative at signed patch boundaries and on slopes', () => {
  for (const origin of [
    vantage(1),
    vantage(3),
    vantage(4),
    { ...vantage(8), x: 1023.96, z: -1024.17 },
  ]) {
    for (let j = 0; j < 9; j++) {
      const pose = { ...origin, height: 0.33 + j * 0.28, pitch: 0.38 - 0.13 * j, yaw: j * 1.47 }
      const source = selectCells(mulchLayer, pose, land)
      const { data, cast, visible } = bedDraw(land, pose, source)
      const all = new Set<string>(),
        near = new Set<string>()
      assert.ok((data.length * area) / 4 >= cast)
      for (let i = 0; i < data.length; i += 4) {
        const key = data[i] + ',' + data[i + 1]
        if (i * area < 4 * visible) near.add(key)
        if (i * area < 4 * cast) all.add(key)
      }
      const ca = Math.cos(pose.yaw),
        sa = Math.sin(pose.yaw)
      const cp = Math.cos(pose.pitch),
        sp = Math.sin(pose.pitch)
      const eye = land.height(pose.x, pose.z) + pose.height
      const a = Math.tan(meadow.fov * 0.5)
      for (let i = 0; i < source.data.length; i += 4) {
        const gx = source.data[i],
          gz = source.data[i + 1]
        const key = gx + ',' + gz
        if (near.has(key)) continue
        for (const u of [0, 0.5, 1])
          for (const v of [0, 0.5, 1]) {
            const px = (gx + u * batch) * mulchLayer.step,
              pz = (gz + v * batch) * mulchLayer.step
            if (Math.hypot(px - pose.x, pz - pose.z, land.height(px, pz) - eye) > mulchLayer.to) continue
            if (i * area < 4 * source.cast) assert.ok(all.has(key))
            // Independently project extreme lateral bends and heights.
            for (let k = 0; k < 8; k++) {
              const x = px + drift * Math.cos((k * Math.PI) / 4),
                z = pz + drift * Math.sin((k * Math.PI) / 4)
              const dx = x - pose.x,
                dz = z - pose.z
              for (const dy of [land.height(x, z) - eye - 0.055, land.height(x, z) - eye + 0.16]) {
                const forward = dx * sa + dz * ca
                const distance = cp * forward + sp * dy
                assert.ok(
                  distance <= 0 ||
                    Math.abs(dx * ca - dz * sa) > ((a * 16) / 9) * distance ||
                    Math.abs(dy * cp - forward * sp) > a * distance,
                  key,
                )
              }
            }
          }
      }
    }
  }
})

test('filtering receivers keeps the entire eye prefix and removes only unreachable shadow cells', () => {
  const p = vantage(3)
  const cells = selectCells(mulchLayer, p, land)
  const all = bedDraw(land, p, cells)
  const kept = bedDraw(land, p, cells, receiverVolume(p))
  assert.equal(kept.visible, all.visible)
  assert.ok(kept.cast >= kept.visible && kept.cast < all.cast)
  const words = (all.visible * 4) / area
  assert.deepEqual(kept.data.subarray(0, words), all.data.subarray(0, words))
})
