import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { gunzipSync } from 'node:zlib'
import { readFileSync } from 'node:fs'
import * as T from 'three'
import { createMaterialGraph } from '@everlight/rendering/material'
import { functionPalette, functions } from '../../../../libraries/materials/recipes'
import { parts, placements, wear, type PartId } from './wear'
import { readCoatAtlas, coatBytes, coatTable, writeCoat, type LocalEdits } from './coat-atlas'
import { coatIds, coats, coatSize, packTile, sizeOf } from './surfaces'
import { buildYard, type Target } from './yard'
import { closeups, eyeHeight, start, stopForLink } from './level'

const yard = buildYard()
const { targets } = yard
const allOf = (name: PartId) => targets.filter((t) => t.part === name)
after(() => yard.parts.forEach(({ geometry }) => geometry.dispose()))

test('every rendered triangle resolves to one part and every applied mask reaches its geometry', () => {
  const touched = targets.map((t) => t.layers.map(() => false))
  const used = new Set<string>()
  for (const { id, geometry } of yard.parts) {
    const { coating, position } = geometry.attributes
    assert.equal(coating.count, position.count)
    assert.equal(coating.itemSize, 3)
    for (let i = 0; i < coating.count; i += 3) {
      const index = coating.getZ(i),
        target = targets[index]
      if (!target || index !== coating.getZ(i + 1) || index !== coating.getZ(i + 2))
        assert.fail('interpolated part index')
      if (parts[target.part].base !== id) assert.fail(target.part)
      const flags = touched[index]
      if (flags.every(Boolean)) continue
      const check = (u: number, v: number) => {
        const x = Math.min(wear.size - 1, Math.floor((u * wear.size) / 65535))
        const y = Math.min(wear.size - 1, Math.floor((v * wear.size) / 65535))
        target.layers.forEach(({ mask, amount }, k) => {
          if (amount > 0 && wear.planes[mask][y * wear.size + x] > 1) flags[k] = true
        })
      }
      // A hand print can fall entirely inside a two-triangle panel.
      // Cover the triangle interior, including long strips near a joint.
      const a = coating.getX(i),
        b = coating.getY(i)
      const dx = coating.getX(i + 1) - a,
        dy = coating.getY(i + 1) - b
      const ex = coating.getX(i + 2) - a,
        ey = coating.getY(i + 2) - b
      const steps =
        Math.ceil(Math.max(Math.abs(dx), Math.abs(dy), Math.abs(ex), Math.abs(ey)) / 4096) + 1
      for (let x = 0; x < steps && !flags.every(Boolean); x++) {
        for (let y = 0; y < steps - x; y++) {
          const s = (x + 0.25) / steps,
            t = (y + 0.25) / steps
          check(a + dx * s + ex * t, b + dy * s + ey * t)
        }
      }
    }
  }
  for (const t of targets) {
    assert.ok(t.layers.length)
    for (const a of t.layers) used.add(a.top)
  }
  const missing = targets.filter((t) => !touched[t.index].every(Boolean))
  assert.deepEqual([...new Set(missing.map((t) => t.part))], [])
  assert.deepEqual(used, new Set(coatIds))
  assert.deepEqual(new Set(targets.map((t) => t.part)), new Set(Object.keys(parts)))
  assert.equal(yard.parts.length, 17)
  assert.equal(targets.length, 7643)
  assert.equal(targets.flatMap((t) => t.layers).length, 8961)
  for (const [key, n] of Object.entries({
    handle: 4,
    backplate: 4,
    lampGuard: 72,
    lampFoot: 12,
    nail: 72,
    braceNail: 24,
    orange: 50,
    ivyLeaf: 2884,
    rosette: 561,
    citrusLeaf: 1365,
    paving: 546,
  }))
    assert.equal(allOf(key as PartId).length, n, key)
})

test('the lower grip polishes, the socket tarnishes, rust collects at the cage ends and feet polish the path', () => {
  const at = (part: PartId, top: string, u: number, v: number) => {
    const layer = allOf(part)[0].layers.find((l) => l.top === top)!
    const size = wear.size
    return (
      (wear.planes[layer.mask][Math.floor(v * size) * size + Math.floor(u * size)] * layer.amount) / 255
    )
  }
  assert.ok(at('handle', 'burnish', 0.5, 0.08) > 0.9)
  assert.equal(at('handle', 'burnish', 0.5, 0.92), 0)
  assert.ok(at('handle', 'patina', 0.5, 0.92) > 0.6)
  assert.ok(at('lampGuard', 'oxide', 0.5, 0.02) > 0.75)
  assert.ok(at('lampGuard', 'oxide', 0.5, 0.98) > 0.75)
  assert.ok(at('lampGuard', 'oxide', 0.5, 0.5) < 0.23)
  assert.ok(at('lampFoot', 'oxide', 0.5, 0.98) > at('lampFoot', 'oxide', 0.5, 0.16))
  assert.ok(at('lampShade', 'soot', 0.5, 0.96) > at('lampShade', 'soot', 0.5, 0.08))
  const path = allOf('paving').map((t) => t.layers.find((l) => l.top === 'scuff')!.amount)
  assert.ok(Math.max(...path) > 8 * Math.min(...path))
})

test('each close-up aims at the requested hardware and clears collisions', () => {
  const camera = new T.PerspectiveCamera(63, 16 / 9, 0.042, 75),
    ray = new T.Raycaster()
  const material = new T.MeshBasicMaterial({ side: T.DoubleSide })
  const meshes = yard.parts.map(({ geometry }) => new T.Mesh(geometry, material))
  try {
    for (const [id, role] of [
      ['handle', 'handle'],
      ['lantern', 'lampFoot'],
    ]) {
      const name = stopForLink(id),
        p = start(name)
      assert.deepEqual(p, closeups[name])
      for (const [x, z, w, d] of yard.blocks)
        assert.ok(Math.abs(x - p.x) >= w + 0.29 || Math.abs(z - p.z) >= d + 0.29)
      camera.position.set(p.x, eyeHeight, p.z)
      camera.rotation.set(p.pitch, -p.yaw, 0, 'YXZ')
      camera.updateMatrixWorld()
      ray.setFromCamera(new T.Vector2(), camera)
      const hit = ray.intersectObjects(meshes, false)[0]
      assert.ok(hit.object instanceof T.Mesh)
      assert.equal(targets[hit.object.geometry.attributes.coating.getZ(hit.faceIndex! * 3)].part, role)
    }
  } finally {
    material.dispose()
  }
})

test('changing, adding or clearing one stack preserves the other ring and each individual leaf', () => {
  const edits: LocalEdits = new Map()
  const rows = () => coatTable(targets, edits).data
  const slice = (a: Float32Array, t: Target) => {
    const first = a[t.index * 4] * 4
    return a.slice(first, first + a[4 * t.index + 1] * 4)
  }
  const original = rows()
  for (const id of ['handle', 'lampFoot', 'orange', 'ivyLeaf', 'paving'] as const) {
    const [a, b] = allOf(id)
    edits.set(a.index, [
      ...a.layers,
      { top: 'oxide', amount: 0.87, follow: 0.42, mask: placements[0].mask },
    ])
    const next = rows()
    assert.equal(slice(next, a).length, slice(original, a).length + 4)
    assert.deepEqual(slice(next, b), slice(original, b))
    edits.set(a.index, [{ ...a.layers[0], amount: 0 }])
    assert.equal(slice(rows(), a)[2], 0)
    edits.set(a.index, [])
    assert.equal(slice(rows(), a).length, 0)
    edits.clear()
    assert.deepEqual(rows(), original)
  }
})

test('atlas matches all dry, wet and physical graph outputs, including row orientation and live replacement', () => {
  const data = gunzipSync(readFileSync(new URL('./maps/coats.rgba.gz', import.meta.url)))
  assert.equal(data.byteLength, coatBytes)
  const stride = 4 * coatSize,
    plane = stride * coatSize
  const saved = Uint8Array.from(data)
  for (const [i, id] of coatIds.entries()) {
    const { source, extent } = coats[id]
    assert.equal(source.source.id, id)
    assert.equal(sizeOf(id), coatSize)
    const graph = createMaterialGraph({ source, functions, palette: functionPalette })
    assert.ok(graph.read().valid, id)
    const region = { x: 41, y: 26, width: 5, height: 7 }
    for (const rain of [0, 1]) {
      const result = graph.inspect('wet', 'value', {
        width: coatSize,
        height: coatSize,
        extentM: [extent, extent],
        inputs: { 'weather.rain': rain },
        region,
      })
      if (!result.ok) assert.fail(JSON.stringify(result.error))
      const maps = packTile(result.value, false)
      for (const channel of rain ? [1] : [0, 2]) {
        const expected = channel === 2 ? maps.physical : maps.color
        for (let y = 0; y < region.height; y++) {
          const start = (i * 3 + channel) * plane + (coatSize - 1 - region.y - y) * stride + region.x * 4
          const k = y * region.width * 4
          assert.deepEqual(
            saved.slice(start, start + region.width * 4),
            expected.slice(k, k + region.width * 4),
            id,
          )
        }
      }
    }
    const dry = new Uint8Array(plane).fill(23)
    writeCoat(saved, id, { width: coatSize, color: dry, wet: dry, physical: dry })
    assert.equal(saved[3 * i * plane], 23)
    assert.deepEqual(
      saved.subarray((i + 1) * 3 * plane),
      new Uint8Array(
        data.buffer,
        data.byteOffset + (i + 1) * 3 * plane,
        coatBytes - (i + 1) * 3 * plane,
      ),
    )
  }
})

test('fetch decodes a static gzip asset and an already decompressed preview response identically', async () => {
  const raw = readFileSync(new URL('./maps/coats.rgba.gz', import.meta.url))
  const expected = new Uint8Array(gunzipSync(raw))
  assert.deepEqual(await readCoatAtlas(new Response(raw)), expected)
  assert.deepEqual(
    await readCoatAtlas(new Response(expected, { headers: { 'Content-Encoding': 'gzip' } })),
    expected,
  )
  await assert.rejects(readCoatAtlas(new Response('incomplete')), /Incomplete/)
  await assert.rejects(readCoatAtlas(new Response(null, { status: 404 })), /404/)
})
