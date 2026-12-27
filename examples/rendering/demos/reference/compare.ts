/** CPU diffuse-only control for D06. Acquires all geometry and the camera from the demo. */
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { rotate } from '@everlight/rendering/host'
import { preview, type Image } from '../../../../packages/reference/src/film'
import { add, cross, dot, mul, sub, type Vec } from '../../../../packages/reference/src/math'
import { renderer } from '../../../../packages/reference/src/render'
import { defineScene, type SceneInput } from '../../../../packages/reference/src/scene'
import { room } from '../room'
import { shapes } from '../kit'
import type { Frame } from '../spec'

const width = 128,
  height = 72,
  seed = 1306,
  spp = 48
const options = { width, height, seed, mode: 'path' as const }
const light = { corner: [-3, 5.6, -3.1], u: [3.8, 0, 0], v: [0, 0, 5.5], radiance: [5, 5, 5] } as const
const digest = (data: Buffer | string) => createHash('sha256').update(data).digest('hex')

function geometry(frame: Frame) {
  const vertices: Vec[] = [],
    triangles: SceneInput['triangles'][number][] = [],
    materials: Vec[] = []
  const meshes = new Map([...shapes(), ...(frame.meshes ?? [])].map((m) => [m.id, m]))
  for (const instance of frame.instances) {
    const mesh = meshes.get(instance.mesh)!
    const { baseColor } = frame.surfaces.find((s) => s.id === instance.surface)!
    const [r, g, b] = baseColor!
    const material = materials.push([r, g, b]) - 1
    const { scale = 1, rotation = [0, 0, 0, 1], position } = instance
    const factors: Vec = typeof scale === 'number' ? [scale, scale, scale] : scale
    const offset = vertices.length
    const p = mesh.positions
    for (let j = 0; j < p.length; j += 3)
      vertices.push(add(position, rotate(rotation, mul([p[j], p[j + 1], p[j + 2]], factors))))
    const indices = mesh.indices
    for (let j = 0; j < indices.length; j += 3) {
      const a = offset + indices[j],
        b = offset + indices[j + 1],
        c = offset + indices[j + 2]
      const area = cross(sub(vertices[b], vertices[a]), sub(vertices[c], vertices[a]))
      // Sphere poles and lathe caps contain zero-area faces.
      if (dot(area, area) > 1e-24) triangles.push({ material, indices: [a, b, c] })
    }
  }
  return defineScene({
    camera: { eye: frame.eye, target: frame.target, fovY: (frame.fov! * 180) / Math.PI },
    environment: [0, 0, 0],
    vertices,
    triangles,
    materials,
    lights: [light],
  })
}
function measure(label: string, action?: string) {
  const frame = room.create()({ time: 0, dt: 0, keys: new Set(), action })
  const scene = geometry(frame)
  const traced = renderer(scene, options)
  const porcelain = frame.instances.findIndex((o) => o.id === 'porcelain')
  assert.ok(porcelain >= 0)
  const ids = traced.diagnostics().material.rgb
  const interior = Array.from({ length: width * height }, (_, i) => i).filter((i) =>
    [-1, 0, 1].every((y) => [-1, 0, 1].every((x) => ids[3 * (i + x + width * y)] === porcelain)),
  )
  assert.ok(interior.length > 8)
  function mean(image: Image) {
    return [0, 1, 2].map(
      (c) => interior.reduce((sum, i) => sum + image.rgb[i * 3 + c], 0) / interior.length,
    )
  }
  traced.accumulate(spp / 2)
  const half = mean(traced.film.image('indirect'))
  traced.accumulate(spp)
  const audit = traced.film.audit()
  assert.equal(audit.nonFinite, 0)
  assert.ok(audit.maxPassError < 1e-12)
  const direct = traced.film.image('direct'),
    indirect = traced.film.image('indirect'),
    all = traced.film.image()
  const report = {
    label,
    scene: digest(JSON.stringify(scene.data)),
    triangles: scene.data.triangles.length,
    samples: traced.stats.camera,
    mask: interior.length,
    maskDigest: digest(JSON.stringify(interior)),
    direct: mean(direct),
    halfIndirect: half,
    indirect: mean(indirect),
    total: mean(all),
    audit,
  }
  console.log(label, report)
  return { report, images: [direct, indirect, all] }
}
const red = measure('red'),
  white = measure('white', '벽 색 교체'),
  shut = measure('closed', '채광창 여닫기')
assert.equal(red.report.maskDigest, white.report.maskDigest)
assert.equal(red.report.maskDigest, shut.report.maskDigest)
assert.notEqual(red.report.scene, white.report.scene)
assert.notEqual(red.report.scene, shut.report.scene)
assert.deepEqual(red.report.direct, white.report.direct)
const ratio = (v: number[]) => v[0] / v[1]
for (const layer of ['indirect', 'halfIndirect'] as const)
  assert.ok(ratio(red.report[layer]) > ratio(white.report[layer]))
assert.ok(red.report.indirect.every((v) => v > 0))
assert.ok(shut.report.total.every((v, i) => v < red.report.total[i] * 0.05))
const photo = { width: width * 3, height: height * 3, rgb: new Float64Array(width * height * 3 * 9) }
for (const [row, entry] of [red, white, shut].entries())
  for (const [col, image] of entry.images.entries()) {
    for (let y = 0; y < height; y++)
      photo.rgb.set(
        image.rgb.subarray(3 * y * width, 3 * (y + 1) * width),
        3 * ((height * row + y) * photo.width + col * width),
      )
  }
const exposure = -1
const png = preview(photo, exposure)
const summary = {
  ...options,
  spp,
  light,
  exposure,
  results: [red.report, white.report, shut.report],
  png: digest(png),
}
function output(name: string, data: Buffer) {
  const path = new URL(name, import.meta.url)
  if (process.argv.includes('--verify'))
    assert.ok(readFileSync(path).equals(data), name + ' differs from the captured result')
  else writeFileSync(path, data)
}
output('comparison.png', png)
output('reference.json', Buffer.from(JSON.stringify(summary, null, 2) + '\n'))
