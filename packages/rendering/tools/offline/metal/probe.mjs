// node --import tsx packages/rendering/tools/offline/metal/probe.mjs room [artifacts/pt-metal]
// Compare geometry queries only. This never publishes an image or selects a path integrator.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { nativeGeometry } from './scene.mjs'
import { dataOf, freezeFrame } from '../../../src/offline/frame.ts'
import { makeCamera } from '../../../src/offline/transport/camera.ts'
import { roomFrame } from '../../../../../examples/rendering/demos/reference/offline.ts'
import { scanFrame } from '../../../../../examples/rendering/spatial-scan/offline.ts'

const [shot, output] = process.argv.slice(2)
assert(
  ['room', 'white', 'closed', 'structure', 'desert'].includes(shot),
  'Expected room, white, closed, structure or desert',
)
const tool = (name) => fileURLToPath(new URL(name, import.meta.url))
const read = (name) =>
  JSON.parse(
    readFileSync(
      tool('../../../../../docs/features/rendering/offline-path-tracing/fixtures/02/' + name + '.json'),
    ),
  )
const sha = (a) => createHash('sha256').update(a).digest('hex')
const report = {
  api: 'metal',
  shot,
  distance:
    'Metal primitive selection with compensated original plane. Native traversal distance reported separately.',
  scope:
    'Double-sided geometric intersections and bounded visibility. No material alpha, full-frame shading or device selection.',
  command: 'node --import tsx packages/rendering/tools/offline/metal/probe.mjs ' + shot,
  host: process.version,
  swift: sha(readFileSync(tool('main.swift'))),
  shader: sha(readFileSync(tool('intersection.metal'))),
}

function fixture() {
  const view = read('native').views.find((v) => v.scene === shot && !v.detail)
  const control = read('d06')
  const f = view
    ? scanFrame(shot === 'structure' ? 0 : 1, { size: view.size, frame: 184 })
    : freezeFrame(roomFrame(shot === 'room' ? 'red' : shot), { time: 0, diffuse: true })
  const [width, height] = f.size
  const { scene } = dataOf(f)
  const rays = makeCamera({ camera: scene.camera, width, height })
  // Sparse, deterministic centre-ray probes on the original film. D06 uses the fixed 78-index mask.
  const pixels = view
    ? [
        ...Object.values(view.roi).map(([x, y, w, h]) => [x + (w >> 1), y + (h >> 1)]),
        ...Array.from({ length: 192 }, (_, i) => [
          Math.floor((((i % 16) + 0.5) * width) / 16),
          Math.floor(((Math.floor(i / 16) + 0.5) * height) / 12),
        ]),
      ]
    : control.mask.map((i) => [i % width, Math.floor(i / width)])
  const begin = performance.now()
  const { geometry: geo, prepare } = nativeGeometry(f, { api: report.api })
  const built = performance.now()
  const query = [],
    expected = []
  for (const [x, y] of pixels) {
    const r = rays(x, y)
    const append = (limit) => {
      const values = Float32Array.of(...r.origin, r.min, ...r.direction, limit)
      const h = geo.intersect(
        Array.from(values.slice(0, 3)),
        Array.from(values.slice(4, 7)),
        values[3],
        values[7],
      )
      query.push(...values)
      expected.push(h ? { id: h.instance, triangle: h.triangle, t: h.t } : null)
      return h
    }
    const hit = append(1e30)
    if (!view) assert.equal(hit?.instance, control.index, 'D06 reference mask drifted')
    if (hit) {
      const margin = Math.max(0.001, hit.t * 1e-4)
      assert.equal(append(hit.t - margin), null)
      assert.equal(append(hit.t + margin)?.instance, hit.instance)
    }
  }
  const tested = performance.now()
  const { vertices, planes, ids, faces, query: submit } = prepare()
  const n = ids.length,
    requests = Float32Array.from(query)
  assert(n > 0 && expected.some((v) => v) && expected.includes(null))
  report.oracle = {
    size: f.size,
    time: f.time,
    sourceKey: f.sourceKey,
    viewKey: f.viewKey,
    triangles: n,
    skippedDegenerate: geo.triangles - n,
    centres: pixels.length,
    queries: expected.length,
    blocked: expected.filter(Boolean).length,
    cpuBuildMs: built - begin,
    cpuQueriesMs: tested - built,
    flattenMs: performance.now() - tested,
    verticesSha256: sha(vertices),
    planesSha256: sha(planes),
    raysSha256: sha(requests),
    referenceSha256: sha(JSON.stringify(expected)),
  }
  return { submit, requests, ids, faces, expected }
}
function compare({ ids, faces, expected }, answer) {
  assert.equal(answer.primitive.length, expected.length)
  let idErrors = 0,
    visibilityErrors = 0,
    triangleDifferences = 0,
    distanceErrors = 0,
    maxErrorM = 0,
    nativeDistanceErrors = 0,
    nativeMaxErrorM = 0
  for (const [i, ref] of expected.entries()) {
    const primitive = answer.primitive[i],
      t = answer.distance[i],
      blocked = answer.blocked[i]
    if (blocked !== Number(!!ref)) visibilityErrors++
    if (ids[primitive] !== ref?.id) idErrors++
    if (faces[primitive] !== ref?.triangle) triangleDifferences++
    const delta = Math.abs((ref?.t ?? 0) - t)
    const native = answer.nativeDistance[i]
    assert(Number.isFinite(native) && native >= 0)
    const nativeDelta = Math.abs((ref?.t ?? 0) - native)
    if (nativeDelta > Math.max(1e-4, (ref?.t ?? 0) * 1e-5)) nativeDistanceErrors++
    nativeMaxErrorM = Math.max(nativeMaxErrorM, nativeDelta)
    if (delta > Math.max(1e-4, (ref?.t ?? 0) * 1e-5)) distanceErrors++
    maxErrorM = Math.max(maxErrorM, delta)
  }
  return {
    idErrors,
    visibilityErrors,
    triangleDifferences,
    distanceErrors,
    maxErrorM,
    nativeDistanceErrors,
    nativeMaxErrorM,
    sha256: answer.sha256,
  }
}
async function run() {
  const data = fixture()
  const { native, build, refit } = await data.submit(data.requests)
  report.native = native
  report.build = compare(data, build)
  report.refit = compare(data, refit)
  for (const phase of [report.build, report.refit])
    assert(
      !phase.idErrors && !phase.triangleDifferences && !phase.visibilityErrors && !phase.distanceErrors,
      'Metal queries differ from CPU geometry',
    )
  report.passed = true
}
try {
  await run()
} catch (e) {
  report.passed = false
  report.code = e.code
  report.error = String(e.message)
  process.exitCode = 1
}
const text = JSON.stringify(report, null, 2)
console.log(text)
if (output) {
  mkdirSync(output, { recursive: true })
  writeFileSync(join(output, shot + '.json'), text + '\n')
}
