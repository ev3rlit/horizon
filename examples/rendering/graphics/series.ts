import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { load, digest } from './freeze'
import { driver, diagnostic } from './profile'
import { ready } from './gates'
import { revisionFor } from './builds'
import { session } from './session'
import { limits } from './guard'
import { cadence, type Evidence } from './evidence'
import { distances } from './read'
import { cost, quality, type Capture, type Cost } from './stats'
import { heights, modes, route, settings, type Height, type Mode, type Api } from './route'

export const file = (
  api: Api,
  height: Height,
  mode: Mode,
  name: string,
  version = 'baseline',
  root = driver.path,
) => join(root, version, api, String(height), mode, name + '.json')

type Input = ReturnType<typeof load>
type Job = { api: Api; height: Height; mode: Mode; name: string; version: string }
type PixelRow = Capture & { digest: string; depth: ReturnType<typeof distances> }
const lightKey = (rows: Evidence[]) =>
  digest(JSON.stringify(rows.map((r) => [r.seq, r.cycles, r.light, r.cascades])))

async function visit(job: Job, inputData: Input) {
  const { api, height, mode, name, version } = job
  const { width } = settings(height, mode)
  const { input, frames, points } = inputData
  const path = file(api, height, mode, name, version)
  const capture = name === 'capture'
  const expected = JSON.parse(readFileSync(join(driver.path, 'gates', api, 'field.json'), 'utf8'))
  const result = await session({ api, height, path, input, version }, async (call, record) => {
    const start = await call('start', { height, mode, capture }, limits.scene)
    record(start)
    const measures: Cost[] = []
    const pixels: PixelRow[] = []
    const timeline: Evidence[] = []
    if (capture) mkdirSync(path + '.frames', { recursive: true })
    for (let seq = 0; seq < route.warm + route.frames; seq++) {
      const index = seq - route.warm
      const read = capture && index >= 0
      const { shot, ...row } = await call('frame', {
        seq,
        height,
        mode,
        capture,
        ...(read ? { mask: frames[index], points: points[mode][index] } : {}),
      })
      const { cycles, light, bytes, cascades, patches } = row
      const state = { seq, cycles, light, shadowReads: row.shadowReads, bytes, cascades, patches }
      timeline.push(state)
      if (row.seq !== seq || read !== !!shot) throw Error('Unexpected frame ' + seq)
      if (shot) {
        const rgb = Buffer.from(shot.rgb, 'base64')
        if (rgb.length !== width * height * 3) throw Error('Display readback mismatch')
        const depth = distances(shot.values, points[mode][index])
        const data = { ...state, depth, values: shot.values, digest: digest(rgb) }
        writeFileSync(join(path + '.frames', seq + '.gz'), gzipSync(rgb, { level: 1 }))
        pixels.push(data)
        record(data)
      } else {
        if (!capture) measures.push(row)
        const t = row.timing
        record({ ...row, timing: t ? { ...t, passes: undefined } : null })
      }
    }
    const resources = await call('end')
    const light = lightKey(timeline)
    const rates = cadence(timeline)
    const base = { ...job, start, resources, light, rates }
    if (!capture) {
      const summary = cost(measures)
      return { ...base, kind: 'cost' as const, measures, summary, pass: summary.pass }
    }
    const ref =
      mode === 'native' && version === 'baseline'
        ? pixels
        : readCapture(api, height, 'native', input).data.pixels
    const metrics = quality(pixels, ref, frames)
    const mismatch = pixels.reduce((n, p) => n + p.depth.mismatches, 0)
    const contact = Math.max(...pixels.map((p) => p.depth.maxContact))
    const pass = rates.pass && mismatch === 0 && contact <= 0.001
    return { ...base, kind: 'capture' as const, metrics, mismatch, contact, pixels, pass }
  })
  if (
    result.browser !== expected.browser ||
    JSON.stringify(result.gpu.adapter) !== JSON.stringify(expected.gpu.adapter)
  )
    throw Error('Device or browser changed')
  return result
}

export type Result = Awaited<ReturnType<typeof visit>>
export function readCapture(
  api: Api,
  height: Height,
  mode: Mode,
  input: string,
  version = 'baseline',
  root = driver.path,
): {
  data: {
    pixels: PixelRow[]
    pass: boolean
    light: string
    metrics: ReturnType<typeof quality>
    start: Result['data']['start']
  }
  build?: Result['build']
  browser: string
  gpu: Result['gpu']
  id: string
} {
  const result = JSON.parse(readFileSync(file(api, height, mode, 'capture', version, root), 'utf8'))
  if (
    result.input !== input ||
    result.api !== api ||
    result.height !== height ||
    result.data.mode !== mode ||
    result.data.kind !== 'capture' ||
    result.data.version !== version ||
    !result.data.pass
  )
    throw Error('Invalid reference ' + [api, height, mode])
  return result
}

function requireLower(job: Job, input: string) {
  const { api, height, mode, version } = job
  const previous = heights[heights.indexOf(height) - 1]
  if (!previous) return
  readCapture(api, previous, mode, input, version)
  if (previous >= 720)
    for (let i = 1; i <= 5; i++) {
      const result = JSON.parse(readFileSync(file(api, previous, mode, 'cost' + i, version), 'utf8'))
      if (result.input !== input || !result.data.pass) throw Error('Missing valid 720p cost')
    }
}

/** Preserve the canonical order before alternating forward and backward rounds. */
export function selectModes(only?: string) {
  if (only === undefined || only === 'all') return [...modes]
  const list = only.split(',')
  const chosen = modes.filter((m) => list.includes(m))
  if (chosen.length !== list.length) throw Error('Invalid or repeated mode')
  return chosen
}

export async function series(
  api: Api,
  which: string,
  where: string,
  only?: string,
  version = 'baseline',
) {
  if (!['capture', 'cost'].includes(which)) throw Error('Expected capture or cost')
  if (version === 'projected') throw Error('Use projected on the slope fixture')
  const revision = revisionFor(version)
  const height = heights.find((v) => String(v) === where)
  if (!height || (height < 720 && which === 'cost')) throw Error('Invalid resolution')
  const data = load(height)
  const qualified = ready(api, data.input)
  if (diagnostic && (height > 720 || (version !== 'baseline' && which !== 'capture')))
    throw Error('Diagnostic candidates are limited to pixel reads through 720p')
  if (!qualified) console.warn('No performance decision on this path')
  const chosen = selectModes(only)
  if (
    ['prefix', 'covered', 'coveredSky'].includes(version) &&
    (api !== 'webgl2' || driver.name !== 'staged' || diagnostic)
  )
    throw Error('Recovery candidates require qualified staged WebGL 2')
  if (
    ['surface', 'covered', 'coveredSky'].includes(version) &&
    chosen.some((m) => !settings(height, m).temporal)
  )
    throw Error('The selected treatment requires a temporal resolve')
  if (version === 'boundedTaa' && (chosen.length !== 1 || chosen[0] !== 'taa'))
    throw Error('The bounded TAA profile is only for full-resolution temporal AA')
  if (version === 'weather' && chosen.some((m) => settings(height, m).temporal))
    throw Error('The weather comparison is only for spatial resolution')
  const names = which === 'cost' ? ['cost1', 'cost2', 'cost3', 'cost4', 'cost5'] : ['capture']
  let script = ''
  for (const [i, name] of names.entries()) {
    // Balance thermal drift. Each round uses a fresh browser per setting.
    for (const mode of i % 2 ? [...chosen].reverse() : chosen) {
      const job = { api, height, mode, name, version }
      requireLower(job, data.input)
      const capture = which === 'cost' ? readCapture(api, height, mode, data.input, version) : null
      const path = file(api, height, mode, name, version)
      const result: Result = existsSync(path)
        ? JSON.parse(readFileSync(path, 'utf8'))
        : await visit(job, data)
      if (
        result.input !== data.input ||
        result.api !== api ||
        result.height !== height ||
        result.data.mode !== mode ||
        result.data.name !== name ||
        result.data.version !== version
      )
        throw Error('Incompatible record')
      const value = result.data
      if (result.build) {
        script ||= result.build.script
        if (result.build.revision !== revision || !script || result.build.script !== script)
          throw Error('Changed renderer build')
      } else if (version !== 'baseline' || which === 'cost') throw Error('Missing renderer build')
      if (value.kind === 'cost') {
        if (value.light !== capture!.data.light) throw Error('Capture and cost histories differ')
        console.log(
          [version, api, height, mode, name],
          value.summary.halves,
          'p95',
          value.summary.gpu?.p95,
        )
      } else
        console.log(
          [version, api, height, mode, name],
          'mismatches',
          value.mismatch,
          'height',
          value.contact,
          'sd',
          value.metrics.deviation,
          'err',
          value.metrics.revealed.p95,
        )
      if (!value.pass && !(diagnostic && value.kind === 'cost' && value.rates.pass))
        throw Error('Acceptance failed ' + path)
    }
  }
}
