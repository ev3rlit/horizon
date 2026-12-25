import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { cpus } from 'node:os'
import { join } from 'node:path'
import { encodePfm, layers, preview, sharedFilm, type Image } from '../../packages/reference/src/film'
import { renderer, type RenderOptions } from '../../packages/reference/src/render'
import type { Counters } from '../../packages/reference/src/integrator'
import type { Intersector } from '../../packages/reference/src/intersect'
import type { Scene } from '../../packages/reference/src/scene'

export function sha256(input: string | Buffer) {
  return createHash('sha256').update(input).digest('hex')
}

export function sourceHash(root = 'packages/reference/src') {
  const files = readdirSync(root)
    .filter((f) => f.endsWith('.ts'))
    .sort()
  return sha256(files.map((f) => f + ' ' + sha256(readFileSync(join(root, f)))).join('\n'))
}

function revision() {
  const git = (...args: string[]) =>
    execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  try {
    return {
      commit: git('rev-parse', 'HEAD'),
      dirty:
        !!git('status', '--porcelain', '-uno') ||
        !!git(
          'ls-files',
          '--others',
          '--exclude-standard',
          'packages/reference/src',
          'scripts/reference',
          'scripts/reference.ts',
        ),
    }
  } catch {
    return { commit: null, dirty: null }
  }
}

function diagnosticPreview(name: string, image: Image, rgb: Float64Array) {
  for (let k = 0; k < rgb.length; k++) {
    const v = image.rgb[k]
    if (name === 'depth') rgb[k] = v > 0 ? 1 / (1 + v * 0.15) : 0
    else if (name === 'normal') rgb[k] = (v + 1) / 2
    else rgb[k] = v < 0 ? 0 : (((v + 1) * [73, 149, 211][k % 3]) % 256) / 255
  }
  return preview({ ...image, rgb })
}

/** What a scene brings when it does not list every triangle itself. */
export type Assembly = {
  /** Added to scene.json, so the scene hash also covers it. */
  data: object
  triangles: number
  index: () => Intersector
  /** Digests of the sources behind the index and the tracing below. */
  code: Record<string, string>
  /** Added to stats.json. */
  report?: object
  /** Fill the shared film without the recorder's own loop. Requires a single level. */
  trace?: (spp: number, storage: SharedArrayBuffer) => Promise<Counters>
}

export async function record(
  scene: Scene,
  options: RenderOptions,
  levels: number[],
  exposure: number,
  out: string,
  assembly?: Assembly,
) {
  const start = performance.now()
  const trace = assembly?.trace
  if (trace && levels.length !== 1) throw new Error('A separate tracer renders a single level')
  const storage = trace && sharedFilm(options.width, options.height)
  const code = {
    ...revision(),
    source: sourceHash(),
    ...assembly?.code,
  }
  const { film, stats, buildMs, accumulate, diagnostics } = renderer(
    scene,
    options,
    assembly?.index,
    storage,
  )
  const spp = levels[levels.length - 1]
  const files: Record<string, string> = {}
  const times: Record<string, number> = {}
  const write = (name: string, data: Buffer) => {
    writeFileSync(join(out, name), data)
    files[name] = sha256(data)
  }
  mkdirSync(out, { recursive: true })
  let renderMs = 0
  for (const level of levels) {
    const t = performance.now()
    if (trace && storage) {
      Object.assign(stats, await trace(level, storage))
      if (
        stats.camera !== options.width * options.height * level ||
        film.counts.some((n) => n !== level)
      )
        throw new Error('Incomplete tile render')
    } else accumulate(level)
    renderMs += performance.now() - t
    times[level] = renderMs
    if (level !== spp) write('spp-' + level + '.pfm', encodePfm(film.image()))
    console.log(out, level + ' spp', Math.round(renderMs) + ' ms')
  }
  const { nonFinite, maxPassError, peak } = film.audit()
  if (nonFinite || maxPassError > 1e-10 * Math.max(1, peak))
    throw new Error('Invalid radiance or pass sum')
  // Export synchronously using one RGB scratch buffer, even at full resolution.
  const rgb = new Float64Array(options.width * options.height * 3)
  for (const name of layers) {
    const image = film.image(name, rgb)
    write(name + '.pfm', encodePfm(image))
    write((name === 'radiance' ? 'preview' : name) + '.png', preview(image, exposure))
  }
  for (const [name, image] of Object.entries(diagnostics())) {
    write(name + '.pfm', encodePfm(image))
    write(name + '.png', diagnosticPreview(name, image, rgb))
  }
  const source = JSON.stringify({ ...scene.data, ...assembly?.data })
  write('scene.json', Buffer.from(source + '\n'))
  const report = {
    code,
    sceneHash: sha256(source),
    camera: scene.data.camera,
    triangles: assembly?.triangles ?? scene.faces.length,
    ...assembly?.report,
    ...options,
    spp,
    exposure,
    termination:
      options.mode === 'path'
        ? { rouletteFrom: 3, maxSurvival: 0.95 }
        : { maxScatter: options.mode === 'direct' ? 1 : 2 },
    cpu: cpus()[0]?.model,
    node: process.version,
    architecture: process.arch,
    peakRssKiB: process.resourceUsage().maxRSS,
    buildMs,
    renderMs,
    elapsedMs: performance.now() - start,
    checkpointsMs: times,
    rays: stats,
    nonFinite,
    maxPassError,
    files,
  }
  writeFileSync(join(out, 'stats.json'), JSON.stringify(report, null, 2) + '\n')
  return report
}

export type RenderRecord = Awaited<ReturnType<typeof record>>
