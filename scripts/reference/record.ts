import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { cpus } from 'node:os'
import { join } from 'node:path'
import { encodePfm, layers, preview, sharedFilm, type Image } from '../../src/reference/film'
import { renderer, type RenderOptions } from '../../src/reference/render'
import type { Scene } from '../../src/reference/scene'
import { stationIndex } from '../../examples/studio/polar-relay/reference/index'
import { instanceData, type Station } from '../../examples/studio/polar-relay/reference/instances'
import { runTiles, workerHeap } from '../../examples/studio/scripts/reference/polar/workers'

export function sha256(input: string | Buffer) {
  return createHash('sha256').update(input).digest('hex')
}

export function sourceHash(root = 'src/reference') {
  const files = readdirSync(root)
    .filter((f) => f.endsWith('.ts'))
    .sort()
  return sha256(files.map((f) => f + ' ' + sha256(readFileSync(join(root, f)))).join('\n'))
}

export function workerHash() {
  return sha256(
    ['worker.mjs', 'workers.ts']
      .map((name) =>
        sha256(
          readFileSync(
            new URL('../../examples/studio/scripts/reference/polar/' + name, import.meta.url),
          ),
        ),
      )
      .join('\n'),
  )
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
          'src/reference',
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

export async function record(
  scene: Scene,
  options: RenderOptions,
  levels: number[],
  exposure: number,
  out: string,
  station?: Station,
  jobs = 1,
) {
  const start = performance.now()
  if (station && station.scene !== scene) throw new Error('Placement and scene mismatch')
  if (!Number.isInteger(jobs) || jobs < 1 || jobs > 8) throw new RangeError('Expected 1 to 8 workers')
  if (jobs > 1 && (!station || levels.length !== 1))
    throw new Error('Tile workers require a single Polar Relay render')
  const storage = jobs > 1 ? sharedFilm(options.width, options.height) : undefined
  const code = {
    ...revision(),
    source: sourceHash(),
    ...(station && { polar: sourceHash('examples/studio/polar-relay/reference') }),
    ...(jobs > 1 && { worker: workerHash() }),
  }
  const { film, stats, buildMs, accumulate, diagnostics } = renderer(
    scene,
    options,
    station ? () => stationIndex(station) : undefined,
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
    if (storage && station) {
      Object.assign(stats, await runTiles(station, options, level, jobs, storage))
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
  const source = JSON.stringify(station ? { ...scene.data, ...instanceData(station) } : scene.data)
  write('scene.json', Buffer.from(source + '\n'))
  const report = {
    code,
    sceneHash: sha256(source),
    camera: scene.data.camera,
    triangles: station?.triangles ?? scene.faces.length,
    ...(station && { jobs }),
    ...(jobs > 1 && { workerHeap }),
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
