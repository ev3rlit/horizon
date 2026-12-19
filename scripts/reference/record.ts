import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { cpus } from 'node:os'
import { join } from 'node:path'
import { encodePfm, layers, preview, type Image } from '../../src/reference/film'
import { renderer, type RenderOptions } from '../../src/reference/render'
import type { Scene } from '../../src/reference/scene'

export function sha256(input: string | Buffer) {
  return createHash('sha256').update(input).digest('hex')
}

export function sourceHash() {
  const root = 'src/reference'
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
          'src/reference',
          'scripts/reference',
          'scripts/reference.ts',
        ),
    }
  } catch {
    return { commit: null, dirty: null }
  }
}

function diagnosticPreview(name: string, image: Image) {
  const rgb = image.rgb.map((v, k) => {
    if (name === 'depth') return v > 0 ? 1 / (1 + v * 0.15) : 0
    if (name === 'normal') return (v + 1) / 2
    return v < 0 ? 0 : (((v + 1) * [73, 149, 211][k % 3]) % 256) / 255
  })
  return preview({ ...image, rgb })
}

export function record(
  scene: Scene,
  options: RenderOptions,
  levels: number[],
  exposure: number,
  out: string,
) {
  const start = performance.now()
  const code = { ...revision(), source: sourceHash() }
  const { film, stats, buildMs, accumulate, diagnostics } = renderer(scene, options)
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
    accumulate(level)
    renderMs += performance.now() - t
    times[level] = renderMs
    if (level !== spp) write('spp-' + level + '.pfm', encodePfm(film.image()))
    console.log(out, level + ' spp', Math.round(renderMs) + ' ms')
  }
  const images = layers.map((layer) => film.image(layer))
  let nonFinite = 0,
    maxPassError = 0
  const [total, direct, indirect, emission] = images
  for (let k = 0; k < total.rgb.length; k++) {
    const combined = direct.rgb[k] + indirect.rgb[k] + emission.rgb[k]
    if (!Number.isFinite(total.rgb[k]) || !Number.isFinite(combined)) nonFinite++
    maxPassError = Math.max(maxPassError, Math.abs(total.rgb[k] - combined))
  }
  if (
    nonFinite ||
    maxPassError >
      1e-10 *
        Math.max(
          1,
          total.rgb.reduce((a, b) => Math.max(a, b), 0),
        )
  ) {
    throw new Error('Invalid radiance or pass sum')
  }
  layers.forEach((name, i) => {
    write(name + '.pfm', encodePfm(images[i]))
    write((i === 0 ? 'preview' : name) + '.png', preview(images[i], exposure))
  })
  for (const [name, image] of Object.entries(diagnostics())) {
    write(name + '.pfm', encodePfm(image))
    write(name + '.png', diagnosticPreview(name, image))
  }
  const source = JSON.stringify(scene.data)
  write('scene.json', Buffer.from(source + '\n'))
  const report = {
    code,
    sceneHash: sha256(source),
    camera: scene.data.camera,
    triangles: scene.faces.length,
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
