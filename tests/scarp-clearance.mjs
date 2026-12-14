// Optional integration probe against the locally installed FBX triangles.
// Cast a vertical ray through the transformed vertices with Three's separate
// intersection routine. No production query grid or camera fitting here.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { Ray, Vector3 } from 'three'
import { cameraAt, fps, surfaceAt } from 'astra-engine/core'
import { scarpSites, scarpPoint, talusFan } from '../dist/core/scarps.js'
import { cliffTop, stoneTop } from '../dist/core/view-obstacles.js'

export async function scans() {
  const { cliff } = JSON.parse(await readFile('assets/desert/local-scans/pack.json', 'utf8'))
  const bytes = (k) => Uint8Array.from(Buffer.from(cliff[k], 'base64')).buffer
  const positions = new Float32Array(bytes('p'))
  const faces = new Uint32Array(bytes('index'))
  return (world, terrain) => {
    const bed = (x, z) => surfaceAt(terrain, x, z)
    const sites = scarpSites(world, terrain)
    const rocks = talusFan(world, terrain, sites)
    const caps = cliffTop(terrain, sites, positions, faces)
    const piles = stoneTop(rocks)
    const top = (x, z) => Math.max(caps(x, z), piles(x, z))
    const audit = (fitted) => {
      let checks = 0,
        affected = 0
      const frames = Math.round(fitted.camera.at(-1).at * fps) + 1
      const views = fitted.bookmarks.concat(
        Array.from({ length: frames }, (_, i) => ({
          id: 'frame ' + i,
          ...cameraAt(fitted.camera, i / fps),
        })),
      )
      const r = new Ray(new Vector3(), new Vector3(0, -1, 0))
      const hit = new Vector3()
      const heights = new Float64Array(views.length).fill(-Infinity)
      for (const s of sites) {
        const indices = []
        for (const [
          i,
          {
            eye: [x, , z],
          },
        ] of views.entries())
          if (Math.hypot(x - s.x, z - s.z) <= s.span) indices.push(i)
        if (!indices.length) continue
        const points = []
        for (let i = 0; i < positions.length; i += 3) {
          const { x, y, z } = scarpPoint(s, positions[i], positions[i + 1], positions[i + 2], bed)
          points.push(new Vector3(Math.fround(x), Math.fround(y), Math.fround(z)))
        }
        for (const i of indices) {
          const [x, , z] = views[i].eye
          r.origin.set(x, 50001, z)
          for (let j = 0; j < faces.length; j += 3) {
            if (
              r.intersectTriangle(
                points[faces[j]],
                points[faces[j + 1]],
                points[faces[j + 2]],
                false,
                hit,
              )
            ) {
              heights[i] = Math.max(heights[i], hit.y)
            }
          }
        }
      }
      for (const [
        i,
        {
          eye: [x, y, z],
          id,
        },
      ] of views.entries()) {
        const h = heights[i]
        const note = world.seed + ' · ' + id
        if (Number.isFinite(h)) {
          affected++
          assert.ok(Math.abs(h - caps(x, z)) < 0.02, note + ' · 상단 높이')
        }
        assert.ok(y - h >= 0.199, note + ' · 암벽')
        for (const {
          center: [a, b, c],
          scale,
        } of rocks) {
          if (Math.abs(x - a) > Math.max(...scale) + 0.1) continue
          assert.ok(
            Math.hypot(x - a, y - b, z - c) > Math.max(...scale) * 0.86 + 0.099,
            note + ' · 낙석',
          )
        }
        checks++
      }
      return { checks, affected, cliffs: sites.length, fallen: rocks.length }
    }
    return { top, audit }
  }
}
