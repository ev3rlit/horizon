// Run with node --import tsx from the repository root. No window, GPU or image writes.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { render } from '@everlight/rendering'
import { createRecordingDevice } from '@everlight/rendering/device'
import { createRenderer, exposureOf } from '@everlight/rendering/host'
import { scans } from '../../../../../../examples/rendering/spatial-scan/scans.ts'
import { bindings, defaults } from '../../../../../../examples/rendering/spatial-scan/render.ts'
import { rangeMetres } from '../../../../../../examples/rendering/spatial-scan/desert.ts'

const shots = [
  { index: 0, size: [1024, 1536], detail: false },
  { index: 1, size: [1939, 811], detail: false },
  { index: 1, size: [950, 1330], detail: true },
]
const signal = { ...defaults, sample: 0, sunSide: 1 }
const { phase } = signal
const time = 7.68
const home = { dx: 0, dy: 0, zoom: 1, travel: 0 }
const filmExposure = { aperture: 2, iso: 120, shutter: 1 / 32 }
const sha = (value) => createHash('sha256').update(value).digest('hex')
const fileHashes = Object.fromEntries(
  [
    'project.tsx',
    'scans.ts',
    'desert.ts',
    'structure.ts',
    'emitter.ts',
    'render.ts',
    'film.ts',
    'filmSurfaces.ts',
  ].map((name) => [name, sha(readFileSync('examples/rendering/spatial-scan/' + name))]),
)
const worlds = scans.map((scan) => [scan.world(false), scan.world(true)])

function inventory(scan, world, film) {
  const doc = film ? scan.film : scan.document
  const [material] = doc.materials
  const [shader] = material.modules
  assert.equal(render.hash(doc), render.hash(render.parse(render.serialize(doc))))
  assert.equal(doc.materials.length, 1)
  assert(world.surfaces.every((s) => s.program === material.id))
  assert.equal(material.id, 'survey')
  assert.equal(shader.fills, 'material.surface')
  assert.equal(material.graph, undefined)
  assert.equal(world.lights.length, 0)
  const meshTriangles = Object.fromEntries(world.meshes.map((m) => [m.id, m.indices.length / 3]))
  const meshData = world.meshes.map((m) => [
    m.id,
    ...['positions', 'normals', 'indices', 'uvs', 'tangents'].map((key) =>
      m[key] == null ? null : [key, m[key].constructor.name, sha(m[key])],
    ),
  ])
  const triangles = world.instances.reduce((n, i) => n + meshTriangles[i.mesh], 0)
  assert(Number.isInteger(triangles))
  const rulerInputs = world.instances
    .filter((i) => i.mesh === 'scale')
    .map((i) => {
      const [x, , z] = i.position
      const fraction = world.surfaces.find((s) => s.id === i.surface).extra[1]
      const distanceM = Math.hypot(x, z)
      assert.equal(fraction, distanceM / rangeMetres)
      return {
        id: i.id,
        surface: i.surface,
        position: i.position,
        distanceM,
        fraction,
        currentSeconds: fraction * scan.duration,
        expectedSecondsAt80m: (distanceM / 80) * scan.duration,
      }
    })
  assert.equal(rulerInputs.length, scan.id === 'desert' ? 3 : 0)
  const exposure = doc.features.find((f) => f.id === 'survey.light')
  const sun = exposure?.implementations[0].modules.find((m) => m.id === 'survey.project')
  const shaderRange =
    scan.id === 'desert' ? 'scan_field(r/' + rangeMetres + '.0)' : 'vec3f(1.0,0.66,1.0)'
  assert(shader.code.includes(shaderRange) || shader.code.includes('let dist=r/' + rangeMetres + '.0;'))
  return {
    world: world.id,
    revision: world.revision,
    meshes: world.meshes.length,
    meshTriangles,
    uniqueMeshTriangles: Object.values(meshTriangles).reduce((a, b) => a + b),
    instancedTrianglesBeforeCulling: triangles,
    instances: world.instances.length,
    meshDataSha256: sha(JSON.stringify(meshData)),
    instanceSha256: sha(JSON.stringify(world.instances)),
    surfaces: world.surfaces,
    lights: world.lights,
    textures: world.textures.length,
    environment: world.environment,
    rulerInputs,
    document: doc.id,
    documentHash: render.hash(doc),
    features: doc.features.map((f) => f.id),
    surfaceModule: shader.id,
    slot: shader.fills,
    materialGraph: Boolean(material.graph),
    uses: shader.uses,
    visibleSunExpression: sun?.code.match(/let aim=(.*);/)?.[1] ?? null,
    hasScreenDerivatives: /dpd[xy]\(/.test(shader.code),
    surfaceCodeSha256: sha(shader.code),
  }
}

// Reproduce project.tsx's fixed-size view inputs. No simulation of the DOM or keyboard.
const inventoryRows = scans.map((scan, i) => worlds[i].map((w, j) => inventory(scan, w, j === 1)))
const captures = []
for (const { index, size, detail } of shots) {
  const scan = scans[index]
  assert.equal(scan.duration * phase, time)
  const cameraAt = (travel) =>
    scan.camera(size[0] / size[1], home.dx, home.dy, home.zoom, travel, detail)
  const live = cameraAt(home.travel)
  const film = { ...live, ...filmExposure }
  const fromPlayback = cameraAt(Math.sin((Math.PI * time) / scan.duration))
  assert.notDeepEqual(fromPlayback.position, live.position)
  const query =
    '?view=' + (index + 1) + '&detail=' + Number(detail) + '&still=1&phase=' + phase + '&clean=1'
  const capture = {
    scene: scan.id,
    size,
    detail,
    time,
    phase,
    ...home,
    live,
    film,
    exposureFactors: [exposureOf(live), exposureOf(film)],
    positionAfterPlaybackFromZero: fromPlayback.position,
    liveQuery: query,
    filmQuery: query + '&quality=film&samples=32',
    recorded: {},
  }
  for (const language of ['wgsl', 'glsl']) {
    const device = createRecordingDevice({ language, compute: language === 'wgsl' })
    const renderer = createRenderer({ device, modules: bindings(signal) })
    const content = (enabled) => ({
      size,
      camera: enabled ? film : live,
      world: worlds[index][+enabled],
      document: enabled ? scan.film : scan.document,
    })
    try {
      const view = await renderer.view({ id: 'survey', ...content(false) })
      function record(enabled, sample) {
        signal.sample = sample
        const at = device.commands.length
        view.render({ time, delta: 0, cut: enabled && sample === 0 })
        return device.commands
          .slice(at)
          .filter((c) => c.kind === 'raster')
          .map((c) => c.label)
      }
      const before = record(false, 0)
      await view.update(content(true))
      const detailed = record(true, 0)
      assert.deepEqual(record(true, 1), detailed)
      await view.update(content(false))
      const restored = record(false, 0)
      assert.deepEqual(before, restored)
      assert.deepEqual(before, ['scan.geometry', 'scan.highlights', 'scan.lens'])
      assert.equal(detailed.length, 18)
      assert.deepEqual(detailed.slice(0, 4), [
        'survey.casters',
        'scan.geometry',
        'survey.integrate',
        'survey.resolve',
      ])
      capture.recorded[language] = { before, detailed, restored }
    } finally {
      renderer.dispose()
      device.dispose()
    }
  }
  assert.deepEqual(capture.recorded.wgsl, capture.recorded.glsl)
  captures.push(capture)
}
const hostInputs = [0, 1].map((sample) => {
  const { inputs } = bindings({ ...signal, sample }).find((m) => m.id === 'survey')
  return Object.fromEntries(Object.entries(inputs).map(([key, get]) => [key, get()]))
})
assert.equal(hostInputs[0]['survey.phase'], hostInputs[1]['survey.phase'])
assert.notDeepEqual(hostInputs[0]['survey.disc'], hostInputs[1]['survey.disc'])
assert.notDeepEqual(hostInputs[0]['survey.offset'], hostInputs[1]['survey.offset'])
console.log(
  JSON.stringify(
    {
      node: process.version,
      sourceSha256: fileHashes,
      hostInputs,
      inventoryRows,
      captures,
      analyticalDistancesM: {
        desert: [rangeMetres, 80, rangeMetres].map((r) => r * phase),
        structureVertical: [0.66, 1, 0.66].map((weight) => (108 * phase) / weight),
      },
    },
    null,
    2,
  ),
)
