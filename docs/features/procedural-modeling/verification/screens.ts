// node --import tsx docs/features/procedural-modeling/verification/screens.ts <output>/p0|p1
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { PNG } from 'pngjs'
import { z } from 'zod'
import { difference, type Difference } from '../../../../packages/rendering/tools/images.js'

const subjects = {
  p0: ['box', 'gltf', 'glb', 'transform'],
  p1: ['armor', 'armor8', 'crate', 'engine', 'engineBefore', 'uv'],
}
const apis = ['webgl2', 'webgpu'] as const
const poses = ['still', 'orbit', 'move'] as const
const camera = z.object({
  position: z.array(z.number()).length(3),
  rotation: z.array(z.number()).length(4),
  fov: z.number(),
  near: z.number(),
  aperture: z.number(),
  shutter: z.number(),
  iso: z.number(),
})
const frame = z.object({
  subject: z.string(),
  pose: z.enum(poses),
  camera,
  image: z.string(),
  sha256: z.string(),
})
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const width = 1280,
  height = 720
const channels = 3
assert.equal(process.argv.length, 3, 'Expected the p0 or p1 capture directory')
const root = resolve(process.argv[2])
const stage = z.enum(['p0', 'p1']).parse(basename(root))
const failures: string[] = []
const frames: Record<string, { sha256: string; rgbSha256: string; brightPixels: number }> = {}
type Comparison = Difference & {
  a: string
  b: string
  sameCamera: boolean
  firstDifference?: { x: number; y: number; channel: string; a: number; b: number }
}
const crossApi: Comparison[] = []
const imports: Comparison[] = []
const edits: Comparison[] = []
const motion: { api: string; subject: string; distinctImages: number; orbit: boolean; move: boolean }[] =
  []
const pictures = new Map<string, { camera: z.infer<typeof camera>; rgb: Uint8Array }>()
let reference: { build: string; browser: string } | undefined

function load(api: (typeof apis)[number]) {
  const report = z
    .object({
      api: z.literal(api),
      stage: z.literal(stage),
      status: z.literal('complete'),
      build: z.string().min(1),
      browser: z.string().min(1),
      resources: z
        .array(
          z.object({
            subject: z.string(),
            allocated: z.number().int().positive(),
            released: z.number().int().positive(),
            remaining: z.literal(0),
            shared: z.array(z.string()),
          }),
        )
        .length(subjects[stage].length),
      frames: z.array(frame).length(subjects[stage].length * poses.length),
    })
    .parse(JSON.parse(readFileSync(join(root, api, 'report.json'), 'utf8')))
  const environment = { build: report.build, browser: report.browser }
  reference ??= environment
  assert.deepEqual(environment, reference, 'Different capture builds or browsers')
  assert.deepEqual(new Set(report.resources.map((r) => r.subject)), new Set(subjects[stage]))
  for (const audit of report.resources) {
    assert.deepEqual(audit.shared.toSorted(), ['scene.indices', 'scene.vertices'])
    assert.equal(audit.allocated, audit.released, api + ' ' + audit.subject)
  }
  for (const shot of report.frames) {
    assert.ok(subjects[stage].includes(shot.subject), 'Unexpected subject ' + shot.subject)
    assert.equal(shot.image, shot.subject + '-' + shot.pose + '.png')
    const path = api + '/' + shot.image
    assert.ok(!pictures.has(path), 'Duplicate ' + path)
    const bytes = readFileSync(join(root, path))
    assert.equal(sha256(bytes), shot.sha256, 'SHA-256 mismatch for ' + path)
    const png = PNG.sync.read(bytes)
    assert.deepEqual([png.width, png.height], [width, height], path)
    const rgb = new Uint8Array(width * height * channels)
    let brightPixels = 0
    for (let i = 0; i < width * height; i++) {
      const r = png.data[4 * i],
        g = png.data[4 * i + 1],
        b = png.data[4 * i + 2]
      rgb[3 * i] = r
      rgb[3 * i + 1] = g
      rgb[3 * i + 2] = b
      // The blue-grey sky is a gradient. Every fixture includes bright lit surfaces.
      if (png.data[4 * i + 3] && Math.max(r, g, b) > 145) brightPixels++
    }
    if (!brightPixels || brightPixels === width * height)
      failures.push('Missing model or sky in ' + path)
    frames[path] = { sha256: shot.sha256, rgbSha256: sha256(rgb), brightPixels }
    pictures.set(path, { camera: shot.camera, rgb })
  }
}

function compare(group: Comparison[], a: string, b: string) {
  const first = pictures.get(a)!,
    second = pictures.get(b)!
  const sameCamera = isDeepStrictEqual(first.camera, second.camera)
  if (!sameCamera) failures.push('Camera mismatch ' + a + ' vs ' + b)
  // Already integer RGB8. The tool's default unit is for normalized floats.
  const picture = (data: Uint8Array) => ({ width, height, channels, data: Uint32Array.from(data) })
  const gap = difference(picture(first.rgb), picture(second.rgb), { channels, unit: 1 })
  const result: Comparison = { a, b, sameCamera, ...gap }
  if (gap.max > 0) {
    const i = first.rgb.findIndex((value, index) => value !== second.rgb[index])
    const pixel = Math.floor(i / channels)
    result.firstDifference = {
      x: pixel % width,
      y: Math.floor(pixel / width),
      channel: 'RGB'[i % channels],
      a: first.rgb[i],
      b: second.rgb[i],
    }
  }
  group.push(result)
  if (group === imports && gap.max !== 0) failures.push('Import differs ' + a + ' vs ' + b)
  if (group === edits && gap.max === 0) failures.push('Edit invisible ' + a + ' vs ' + b)
  // No numerical inter-API error budget was specified for P0/P1.
}

// q and -q describe the same view. Only discount floating point roundoff.
function sameRotation(a: number[], b: number[]) {
  return [1, -1].some((sign) => a.every((v, i) => Math.abs(v - sign * b[i]) <= 16 * Number.EPSILON))
}

function checkMotion(api: string, subject: string) {
  const paths = poses.map((pose) => api + '/' + subject + '-' + pose + '.png')
  const distinctImages = new Set(paths.map((path) => frames[path].rgbSha256)).size
  const [start, turned, moved] = paths.map((path) => pictures.get(path)!.camera)
  const orbit =
    !isDeepStrictEqual(start.position, turned.position) && !sameRotation(start.rotation, turned.rotation)
  const move =
    !isDeepStrictEqual(turned.position, moved.position) && sameRotation(turned.rotation, moved.rotation)
  motion.push({ api, subject, distinctImages, orbit, move })
  if (distinctImages !== poses.length || !orbit || !move)
    failures.push('Camera path did not change as expected for ' + api + '/' + subject)
}

try {
  for (const api of apis) load(api)
  for (const subject of subjects[stage]) {
    for (const api of apis) checkMotion(api, subject)
    for (const pose of poses) {
      const suffix = '/' + subject + '-' + pose + '.png'
      compare(crossApi, 'webgl2' + suffix, 'webgpu' + suffix)
    }
  }
  for (const api of apis)
    for (const pose of poses) {
      const path = (subject: string) => api + '/' + subject + '-' + pose + '.png'
      if (stage === 'p0') {
        for (const imported of ['gltf', 'glb']) compare(imports, path('box'), path(imported))
      } else {
        compare(edits, path('armor8'), path('armor'))
        compare(edits, path('engineBefore'), path('engine'))
      }
    }
} catch (error) {
  failures.push(String(error))
}
const status = failures.length ? 'failed' : 'complete'
const result = {
  stage,
  status,
  width,
  height,
  unit: 'RGB8',
  frames,
  motion,
  crossApi,
  imports,
  edits,
  failures,
}
const output = join(root, 'differences.json')
writeFileSync(output, JSON.stringify(result, null, 2) + '\n')
console.log({
  output,
  status,
  pairs: crossApi.length,
  imports: imports.length,
  edits: edits.length,
  failures,
})
if (failures.length) process.exitCode = 1
