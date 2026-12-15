// Optional integration probe against the locally installed FBX triangles.
// Cast a vertical ray through the transformed vertices with Three's separate
// intersection routine. No production query grid or camera fitting here.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { Ray, Vector3 } from 'three'
import { gateClearance } from '../scripts/megascans/gate.mjs'
import { cameraAt, fps, surfaceAt } from 'astra-engine/core'
import { scarpChart, scarpSites, scarpPoint, talusFan } from '../dist/core/scarps.js'
import { cliffTop, stoneTop } from '../dist/core/view-obstacles.js'

export async function scans() {
  const { cliff } = JSON.parse(await readFile('assets/desert/local-scans/pack.json', 'utf8'))
  return scanAudit(cliff)
}
export function scanAudit(cliff) {
  const bytes = (k) => Uint8Array.from(Buffer.from(cliff[k], 'base64')).buffer
  const raw = new Float32Array(bytes('p'))
  const rim = cliff.rim ? new Uint8Array(bytes('rim')) : undefined
  const positions = rim ? scarpChart(raw) : raw
  const faces = new Uint32Array(bytes('index'))
  return (world, terrain) => {
    const bed = (x, z) => surfaceAt(terrain, x, z)
    const sites = scarpSites(world, terrain)
    const rocks = talusFan(world, terrain, sites)
    const caps = cliffTop(terrain, sites, positions, faces, rim)
    const piles = stoneTop(rocks)
    const top = (x, z) => Math.max(caps(x, z), piles(x, z))
    const audit = (fitted, existing = []) => {
      const obstacles = rocks.concat(existing)
      let checks = 0,
        affected = 0
      const frames = Math.round(fitted.camera.at(-1).at * fps) + 1
      const views = (fitted.bookmarks ?? []).concat(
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
          const { x, y, z } = scarpPoint(
            s,
            positions[i],
            positions[i + 1],
            positions[i + 2],
            bed,
            rim?.[i / 3],
          )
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
        if (world.terrain.ledges)
          assert.ok(
            y - Math.max(world.water?.level ?? -Infinity, bed(x, z)) > 0.23,
            note + ' · 수면 또는 지표',
          )
        for (const {
          center: [a, b, c],
          scale,
        } of obstacles) {
          if (Math.abs(x - a) > Math.max(...scale) + 0.1) continue
          assert.ok(
            Math.hypot(x - a, y - b, z - c) > Math.max(...scale) * 0.86 + 0.099,
            note + ' · 낙석',
          )
        }
        checks++
      }
      const gate = world.terrain.ledges ? gateClearance(world, views, bed) : undefined
      return { checks, affected, cliffs: sites.length, fallen: rocks.length, gate }
    }
    // Direct probes through rock, independent of whether an authored
    // camera happens to travel over a ledge.
    function probe() {
      const ray = new Ray(new Vector3(), new Vector3(0, -1, 0)),
        hit = new Vector3()
      let checks = 0
      for (const s of sites) {
        const points = []
        for (let i = 0; i < positions.length; i += 3) {
          const v = scarpPoint(s, positions[i], positions[i + 1], positions[i + 2], bed, rim?.[i / 3])
          points.push(new Vector3(v.x, v.y, v.z))
        }
        let exposed = 0
        for (const u of [-0.32, -0.18, 0, 0.12, 0.31])
          for (const v of [-0.08, 0, 0.061, 0.11]) {
            const x = s.x + s.span * (u * s.nz + v * s.nx),
              z = s.z + s.span * (-u * s.nx + v * s.nz)
            ray.origin.set(x, 50001, z)
            let highest = -Infinity
            for (let j = 0; j < faces.length; j += 3)
              if (
                ray.intersectTriangle(
                  points[faces[j]],
                  points[faces[j + 1]],
                  points[faces[j + 2]],
                  false,
                  hit,
                )
              )
                highest = Math.max(highest, hit.y)
            const computed = caps(x, z)
            assert.ok(
              computed === highest || Math.abs(computed - highest) < 0.0001,
              [world.name, x, z, computed, highest].join(' · '),
            )
            if (highest > bed(x, z) + 0.04) exposed++
            checks++
          }
        assert.ok(exposed > 0, world.name + ' · buried ' + JSON.stringify(s))
      }
      return checks
    }
    return { top, audit, probe }
  }
}
