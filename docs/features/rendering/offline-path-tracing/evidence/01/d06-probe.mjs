// Run from the repository root with the same TSX_TSCONFIG_PATH as compare.ts.
// Probe only. Never import or run the comparator's file writer.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { format } from 'node:util'
import { transformSync } from 'esbuild'

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trimEnd()
const hash = (value) => createHash('sha256').update(value).digest('hex')
const baseline = '32c5c6017c5150e78af9bd141b2597fb81fbc404'
const oldFile = 'packages/rendering/src/scene/meshes.ts'
const dir = 'examples/rendering/demos/reference/'
const source = readFileSync(dir + 'compare.ts', 'utf8')
const png = readFileSync(dir + 'comparison.png')
const json = readFileSync(dir + 'reference.json')
const reference = JSON.parse(json)
assert.equal(hash(png), reference.png)

// Resolve the original module's imports against this checkout. Only the historical
// primitive builder body and its local helpers come from the pinned Git object.
async function inMemory(file, text) {
  const req = createRequire(resolve(file))
  const { code } = transformSync(text, { loader: 'ts', format: 'esm' })
  const absolute = code.replace(/from "([^"]+)"/g, (literal, name) =>
    name.startsWith('node:') ? literal : 'from "' + pathToFileURL(req.resolve(name)).href + '"',
  )
  return import('data:text/javascript;base64,' + Buffer.from(absolute).toString('base64'))
}
const beforeMeasure = source.indexOf('function measure(')
assert.ok(beforeMeasure > 0)
const { geometry, room, options, light, spp } = await inMemory(
  dir + 'compare.ts',
  source.slice(0, beforeMeasure) + '\nexport { geometry, room, options, light, spp }',
)
const historical = await inMemory(oldFile, git('show', baseline + ':' + oldFile))
const sphere = historical.sphereMesh('sphere', { segments: 40 })
const cylinder = historical.cylinderMesh('cylinder')
const variants = [
  ['current', []],
  ['oldSphere', [sphere]],
  ['oldCylinder', [cylinder]],
  ['bothOld', [sphere, cylinder]],
]
const actions = { red: undefined, white: '벽 색 교체', closed: '채광창 여닫기' }
const runs = []
let red
const reports = []
for (const row of reference.results) {
  assert.ok(Object.hasOwn(actions, row.label))
  const frame = room.create()({ time: 0, dt: 0, keys: new Set(), action: actions[row.label] })
  const { vertices, ...rest } = geometry(frame).data
  const distances = []
  for (const [name, overrides] of variants) {
    // geometry() resolves the last mesh of each id in the frame.
    const data = geometry({ ...frame, meshes: [...frame.meshes, ...overrides] }).data
    const { vertices: points, ...other } = data
    assert.deepEqual(other, rest)
    assert.equal(points.length, vertices.length)
    let changed = 0,
      maxDeltaM = 0
    for (let i = 0; i < points.length; i++)
      for (let k = 0; k < 3; k++) {
        const delta = Math.abs(points[i][k] - vertices[i][k])
        if (delta > 0) changed++
        maxDeltaM = Math.max(maxDeltaM, delta)
      }
    if (row.label === 'red' && name === 'current') red = data
    const scene = hash(JSON.stringify(data))
    distances.push({ name, changed, maxDeltaM, scene, matchesSaved: scene === row.scene })
  }
  assert.deepEqual(
    distances.map((d) => d.changed),
    [0, 43, 22, 65],
  )
  assert.deepEqual(
    distances.map((d) => d.matchesSaved),
    [false, false, false, process.version === 'v24.18.0'],
  )
  const scene = distances[0].scene
  // Opposite tests. Alter the material/lighting while retaining geometry, then alter base color.
  const projected = (changes) => hash(JSON.stringify(geometry({ ...frame, ...changes }).data))
  const changeSurface = (options) =>
    frame.surfaces.map((s) => (s.id === 'bisque' ? { ...s, ...options } : s))
  const controls = {
    withoutSpots: projected({ lights: [] }) === scene,
    withoutSun: projected({ lux: 0 }) === scene,
    alteredBisque: projected({ surfaces: changeSurface({ roughness: 0, metallic: 1 }) }) === scene,
    blackBisque: projected({ surfaces: changeSurface({ baseColor: [0, 0, 0, 1] }) }) === scene,
  }
  assert.deepEqual(Object.values(controls), [true, true, true, false])
  runs.push({
    label: row.label,
    vertices: vertices.length,
    floorBlue: rest.materials[frame.instances.findIndex((s) => s.id === 'tile0-0')][2],
    linearB0: ((0xb0 / 255 + 0.055) / 1.055) ** 2.4,
    inputSpots: frame.lights.length,
    inputSunLux: frame.lux,
    unchangedScene: controls,
    distances,
  })
  reports.push({ ...row, scene })
}
for (const { floorBlue, linearB0 } of runs) assert.equal(floorBlue, linearB0)

// Optional second runtime, geometry only. The extra process returns the red scene through a pipe.
if (process.argv.includes('--geometry-only')) {
  assert.equal(process.version, 'v24.18.0')
  console.log(JSON.stringify({ node: process.version, v8: process.versions.v8, runs, red }))
} else {
  assert.equal(process.version, 'v22.16.0')
  let secondRuntime
  if (process.env.D06_NODE24) {
    const other = JSON.parse(
      execFileSync(
        process.env.D06_NODE24,
        ['--import', 'tsx', fileURLToPath(import.meta.url), '--geometry-only'],
        { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 },
      ),
    )
    const { red: sample, ...info } = other
    const deltas = {}
    for (const [field, value] of Object.entries(red)) {
      if (JSON.stringify(value) === JSON.stringify(sample[field])) continue
      const changes = []
      function compare(left, right, path) {
        if (typeof left === 'object') {
          assert.deepEqual(Object.keys(left), Object.keys(right))
          for (const key of Object.keys(left)) compare(left[key], right[key], path + '.' + key)
        } else if (left !== right) changes.push({ path, left, right, delta: Math.abs(left - right) })
      }
      compare(value, sample[field], field)
      const largest = changes.reduce((a, b) => (a.delta >= b.delta ? a : b))
      deltas[field] = { changed: changes.length, largest }
    }
    secondRuntime = { ...info, redDifferences: deltas }
  }

  // Verify the exact Node report text. If any other printed value changed this comparison fails.
  const log = readFileSync(process.env.D06_LOG ?? new URL('./d06-verify.txt', import.meta.url), 'utf8')
  const printed = reports.map((row) => format(row.label, row)).join('\n') + '\n'
  const mismatch = 'reference.json differs from the captured result'
  const onlySceneInReports = log.includes(printed)
  assert.ok(onlySceneInReports, 'Run compare.ts --verify and capture the full log first')
  assert.ok(log.includes(mismatch) && !log.includes('comparison.png differs from the captured result'))
  const exposure = Number(source.match(/const exposure = (-?[\d.]+)/)[1])
  const reconstructed = { ...options, spp, light, exposure, results: reports, png: hash(png) }
  assert.deepEqual({ ...reconstructed, results: reference.results }, reference)
  console.log(
    JSON.stringify(
      {
        revision: git('rev-parse', 'HEAD'),
        baseline,
        node: process.version,
        host: process.platform + '/' + process.arch,
        sourceSHA256: hash(source),
        pngSHA256: hash(png),
        savedJsonSHA256: hash(json),
        reconstructedJsonSHA256: hash(JSON.stringify(reconstructed, null, 2) + '\n'),
        onlySceneInReports,
        v8: process.versions.v8,
        runs,
        secondRuntime,
      },
      null,
      2,
    ),
  )
}
