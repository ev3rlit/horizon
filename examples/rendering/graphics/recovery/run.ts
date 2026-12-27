import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { join } from 'node:path'
import { session } from '../session'
import { ready } from '../gates'
import { revisionFor } from '../builds'
import { exclusive, limits } from '../guard'
import { digest, folder, load } from '../freeze'
import { driver, diagnostic } from '../profile'
import { modes, lengthOf, type TestMode } from './motion'
import type { Api } from '../route'
import { paths, turnFrames, type PathMode } from './turn'
import { airCount, airModes, type AirMode } from './air'
import { surveyCount, scenes, type Survey } from './survey'
import { floorFrames, floorModes, type FloorMode } from './approach'
import { choice, compatible, coverage, timerPage, visits } from './cost-plan'
import { shifts, length as shiftLength, type Shift } from './combined'
import { skyFrames } from './sky'
import { optionCosts } from './option-cost'

const [api, stage, only] = process.argv.slice(2).filter((v) => !v.startsWith('--'))
if (
  (api !== 'webgpu' && api !== 'webgl2') ||
  driver.name !== (api === 'webgpu' ? 'review' : 'staged') ||
  diagnostic
)
  throw Error('Use webgpu --review or webgl2 --staged after qualification')
// The motion input precedes the separate slope and atmosphere probes. Keep its
// page and renderer stable even if a later test adds a new entry point.
const validation =
  stage === 'turn'
    ? 'e7a6b228bb698568bbeb325928b8463dc6473cc7'
    : stage === 'motion'
      ? '68213f5148910a2688238c43b66fee4f23484d88'
      : stage === 'trailing'
        ? '3370da91c5f264058f582c027e9c80f3db8df56e'
        : 'df3073bf77a80f2ca171c89cac4718fdf067a6c4'
const { input: route } = load(180)
const folderOf = (api: Api) => join(driver.path, 'validation', api)
const control = JSON.parse(readFileSync(join(driver.path, 'gates', api, 'field.json'), 'utf8'))
const compact = (data: unknown) => gzipSync(JSON.stringify(data), { level: 1 }).toString('base64')
function verify(
  record: {
    input: string
    api: string
    gpu: typeof control.gpu
    browser: string
    stats: { textures: number; buffers: number }
  },
  input: string,
) {
  if (
    record.input !== input ||
    record.api !== api ||
    record.browser !== control.browser ||
    JSON.stringify(record.gpu.adapter) !== JSON.stringify(control.gpu.adapter) ||
    record.stats.textures ||
    record.stats.buffers
  )
    throw Error('Mismatched device or resources')
}

const floorSources: Readonly<Record<string, string>> = {
  approach: '159a945b60f45c672d689d316d050abeafdfc16b',
  limited: 'f0f4a8237276f569521a3deedcf2b004c20260e0',
}
async function floorSeries(api: Api, mode: FloorMode) {
  const validation = floorSources[stage]
  const input = digest(readFileSync('examples/rendering/graphics/recovery/approach.ts'))
  const pathOf = (name: string, variant: FloorMode) => join(folderOf(api), name, variant + '.json')
  const path = pathOf(stage, mode)
  const frames = path + '.frames'
  const prior = (name: string, variant: FloorMode) => {
    const old = JSON.parse(readFileSync(pathOf(name, variant), 'utf8'))
    verify(old, input)
    if (
      old.build.revision !== floorSources[name] ||
      old.data.mode !== variant ||
      old.data.rows.length !== floorFrames ||
      !old.id ||
      old.driver !== driver.name
    )
      throw Error('Missing prior floor record')
    return old.id as string
  }
  if (stage !== 'approach') {
    const ids = floorModes.map((m) => prior('approach', m))
    if (mode !== 'reprojected' || new Set(ids).size !== floorModes.length)
      throw Error('Expected three independent approach modes')
  }
  if (existsSync(path)) {
    prior(stage, mode)
    return
  }
  const result = await session({ api, height: 180, input, path, validation }, async (call, record) => {
    await call('startApproach', mode, limits.scene)
    const rows = []
    mkdirSync(frames)
    for (let i = 0; i < floorFrames; i++) {
      const { captures, rgb, ...values } = await call('floorFrame', i)
      if (values.seq !== i || !!rgb !== i >= 48) throw Error('Missing floor capture')
      const bytes = Buffer.from(rgb, 'base64')
      if (rgb) {
        if (bytes.length !== 320 * 180 * 3) throw Error('Invalid screen')
        writeFileSync(join(frames, i + '.gz'), gzipSync(bytes), { flag: 'wx' })
      }
      const row = { ...values, captures: compact(captures), digest: rgb ? digest(bytes) : null }
      rows.push(row)
      record(row)
    }
    const released = await call('endApproach')
    return { mode, rows, released }
  })
  verify(result, input)
  console.log(api, stage, mode, result.data.rows.length, result.id)
}

async function floorTiming(api: Api) {
  const input = digest(readFileSync('examples/rendering/graphics/recovery/approach.ts'))
  const refs = new Map()
  for (const visit of visits) {
    const { name, revision } = choice(visit)
    if (refs.has(name)) continue
    const ref = JSON.parse(readFileSync(join(folderOf(api), name, 'reprojected.json'), 'utf8'))
    verify(ref, input)
    if (
      ref.build.revision !== revision ||
      ref.data.mode !== 'reprojected' ||
      ref.data.rows.length !== floorFrames ||
      ref.driver !== driver.name
    )
      throw Error('Missing visual control ' + name)
    refs.set(name, ref)
  }
  for (const visit of visits) {
    const { name, revision } = choice(visit)
    const ref = refs.get(name)
    const dir = join(folderOf(api), 'timing')
    if (existsSync(dir) && readdirSync(dir).some((v) => v.endsWith('.partial')))
      throw Error('Inspect incomplete floor timing before any new device activity')
    const path = join(dir, visit + '.json')
    const run = existsSync(path)
      ? JSON.parse(readFileSync(path, 'utf8'))
      : await session(
          { api, height: 180, input, path, validation: revision, timerPage },
          async (call, record) => {
            await call('startFloorClock', undefined, limits.scene)
            const rows = []
            for (let seq = 0; seq < floorFrames; seq++) {
              const row = await call('floorClock', seq)
              record(row)
              rows.push(row)
            }
            return { visit, ref: ref.id, rows, released: await call('endApproach') }
          },
        )
    verify(run, input)
    if (
      run.build.revision !== revision ||
      run.build.timerPage !== timerPage ||
      run.data.visit !== visit ||
      run.driver !== driver.name ||
      run.data.ref !== ref.id ||
      run.data.released.textures ||
      run.data.released.buffers
    )
      throw Error('Timing and capture identities must match')
    for (const row of run.data.rows) compatible(row, ref.data.rows[row.seq])
    const valid = coverage(run.data.rows, visit.includes('-'))
    console.log(api, 'floor', visit, valid, run.id)
  }
}

const skySources: Readonly<Record<string, string>> = {
  sky: '3b3c003c295f4ba39deb0111e583acae745038a1',
  skyGeometry: '2463bb6bd0882f821dd6c36990ac880c33de6792',
  skyLimited: 'eb060c3056cab27cf8429111d29860a69d84ca45',
}
async function stationary(api: Api) {
  const input = digest(readFileSync('examples/rendering/graphics/recovery/sky.ts'))
  const dir = join(folderOf(api), 'stationary')
  if (existsSync(dir) && readdirSync(dir).some((v) => v.endsWith('.partial')))
    throw Error('Inspect the interrupted sky acquisition')
  const path = join(dir, stage + '.json')
  const validation = skySources[stage]
  const inspect = (
    s: Parameters<typeof verify>[0] & {
      driver: string
      build: { revision: string }
      data: { name: string; rows: unknown[]; released: { textures: number; buffers: number } }
    },
    name: string,
  ) => {
    verify(s, input)
    if (
      s.driver !== driver.name ||
      s.build.revision !== skySources[name] ||
      s.data.name !== name ||
      s.data.rows.length !== skyFrames ||
      s.data.released.textures ||
      s.data.released.buffers
    )
      throw Error('Invalid sky acquisition')
  }
  const prior = Object.keys(skySources).slice(0, Object.keys(skySources).indexOf(stage))
  if (prior.length > 2) throw Error('Two sky options at most')
  for (const name of prior) inspect(JSON.parse(readFileSync(join(dir, name + '.json'), 'utf8')), name)
  const run = existsSync(path)
    ? JSON.parse(readFileSync(path, 'utf8'))
    : await session({ api, height: 180, input, path, validation }, async (call, record) => {
        await call('startSky', undefined, limits.scene)
        const rows = []
        for (let i = 0; i < skyFrames; i++) {
          const sample = await call('sampleProbe', i)
          if (!('rgb' in sample) || sample.seq !== i || !sample.rgb) throw Error('Incomplete sky frame')
          const { captures, rgb, ...rest } = sample
          const bytes = Buffer.from(rgb, 'base64')
          if (bytes.length !== 320 * 180 * 4) throw Error('Invalid sky RGB')
          const row = { ...rest, captures: compact(captures), rgb, digest: digest(bytes) }
          record(row)
          rows.push(row)
        }
        return { name: stage, rows, released: await call('endProbe') }
      })
  inspect(run, stage)
  console.log(api, stage, run.data.rows.length, run.id)
}
async function ride(api: Api, shift: Shift) {
  const validation = '93222a41dfacaa93aa347fb995053612d5fe2f22'
  const input = digest(readFileSync('examples/rendering/graphics/recovery/combined.ts'))
  const dir = join(folderOf(api), 'combined')
  if (existsSync(dir) && readdirSync(dir).some((v) => v.endsWith('.partial')))
    throw Error('Review the incomplete integration run before any new device activity')
  const path = join(dir, shift + '.json')
  const run = existsSync(path)
    ? JSON.parse(readFileSync(path, 'utf8'))
    : await session({ api, height: 180, input, path, validation }, async (call, record) => {
        await call('startCombined', shift, limits.scene)
        const rows = []
        for (let i = 0; i < shiftLength(shift); i++) {
          const row = await call('rideFrame', i)
          if (row.seq !== i || !row.timing || !row.capture) throw Error('Incomplete integration frame')
          const image = Buffer.from(row.capture.rgb, 'base64')
          if (image.length !== 320 * 180 * 3) throw Error('Missing integrated view')
          const saved = { ...row, digest: digest(image) }
          record(saved)
          rows.push(saved)
        }
        return { shift, rows, released: await call('endCombined') }
      })
  verify(run, input)
  if (
    run.driver !== driver.name ||
    run.build.revision !== validation ||
    run.data.shift !== shift ||
    run.data.rows.length !== shiftLength(shift) ||
    run.data.released.textures ||
    run.data.released.buffers
  )
    throw Error('Invalid integration run')
  console.log(api, stage, shift, run.data.rows.length, run.id)
}

async function plates(api: Api, mode: TestMode) {
  const input = digest(readFileSync('examples/rendering/graphics/recovery/motion.ts'))
  const path = join(folderOf(api), stage === 'trailing' ? 'trailing' : '', mode + '.json')
  if (existsSync(path)) {
    const old = JSON.parse(readFileSync(path, 'utf8'))
    verify(old, input)
    if (
      old.build.revision !== validation ||
      old.data.mode !== mode ||
      old.data.rows.length !== lengthOf(mode)
    )
      throw Error('Incomplete prior acquisition')
    return
  }
  const result = await session({ api, height: 180, input, path, validation }, async (call, record) => {
    await call('startMotion', mode, limits.scene)
    const rows = []
    for (let seq = 0; seq < lengthOf(mode); seq++) {
      const r = await call('move', seq)
      if (r.seq !== seq) throw Error('Out of order')
      const row = 'capture' in r && r.capture ? { ...r, capture: compact(r.capture) } : r
      record(row)
      rows.push(row)
    }
    const released = await call('endMotion')
    return { mode, rows, released }
  })
  verify(result, input)
  console.log(api, mode, result.data.rows.length, result.id)
}

async function sample(api: Api, mode: Survey | AirMode | PathMode) {
  const turning = (paths as readonly string[]).includes(mode)
  const air = mode === 'airFull' || mode === 'airPrefix'
  const count = turning ? turnFrames : air ? airCount : surveyCount(mode as Survey)
  const input = digest(
    readFileSync(
      'examples/rendering/graphics/recovery/' + (turning ? 'turn' : air ? 'air' : 'survey') + '.ts',
    ),
  )
  const projected = stage === 'projected'
  const path = join(folderOf(api), turning ? 'turn' : projected ? 'projected' : '', mode + '.json')
  const build = projected ? { version: 'projected' } : { validation }
  if (existsSync(path)) {
    const old = JSON.parse(readFileSync(path, 'utf8'))
    verify(old, input)
    if (
      old.data.mode !== mode ||
      old.data.rows.length !== count ||
      old.build.revision !== (projected ? revisionFor('projected') : validation)
    )
      throw Error('Incomplete prior probe')
    return
  }
  const height = air ? 90 : 180
  const result = await session({ api, height, input, path, ...build }, async (call, record) => {
    if (turning) await call('startTurn', mode as PathMode, limits.scene)
    else if (air) await call('startAir', mode, limits.scene)
    else await call('startSurvey', mode as Survey, limits.scene)
    const rows = []
    for (let i = 0; i < count; i++) {
      const { captures, ...values } = await call('sampleProbe', i)
      if (values.seq !== i) throw Error('Unexpected probe sequence')
      const row = { ...values, captures: compact(captures) }
      rows.push(row)
      record(row)
    }
    const released = await call('endProbe')
    return { mode, rows, released }
  })
  verify(result, input)
  console.log(api, mode, count, result.id)
}

try {
  await exclusive(async () => {
    if (!ready(api, route)) throw Error('Missing hardware qualification')
    if (stage === 'skyCosts' || stage === 'stoneCosts') {
      if (only) throw Error('Run the complete option timing order')
      return optionCosts(api, stage, folderOf(api), verify)
    }
    if (Object.hasOwn(skySources, stage)) {
      if (only) throw Error('Run the full sky sequence')
      return stationary(api)
    }
    if (stage === 'combined') {
      if (only) throw Error('Run both directions')
      for (const shift of shifts) await ride(api, shift)
      return
    }
    if (stage === 'timing') {
      if (only) throw Error('Run the whole timing order')
      return floorTiming(api)
    }
    if (Object.hasOwn(floorSources, stage)) {
      if (only) throw Error('Run the whole floor check')
      for (const mode of floorModes)
        if (stage === 'approach' || mode === 'reprojected') await floorSeries(api, mode)
      return
    }
    if (stage === 'survey' || stage === 'air' || stage === 'projected' || stage === 'turn') {
      const list = stage === 'turn' ? paths : stage === 'air' ? airModes : scenes
      if (only && !list.some((mode) => mode === only)) throw Error('Invalid probe mode')
      for (const mode of list) if (!only || only === mode) await sample(api, mode)
      return
    }
    if (stage !== 'motion' && stage !== 'trailing') throw Error('Unknown validation stage')
    const chosen =
      stage === 'motion'
        ? modes
        : modes.filter(
            (m) => m.endsWith('Fresh') || m === 'shutter' || m === 'pressure' || m === 'headroom',
          )
    if (stage === 'trailing') {
      for (const name of modes) {
        const original = JSON.parse(readFileSync(join(folderOf(api), name + '.json'), 'utf8'))
        verify(original, digest(readFileSync('examples/rendering/graphics/recovery/motion.ts')))
        if (
          original.build.revision !== '68213f5148910a2688238c43b66fee4f23484d88' ||
          original.data.mode !== name ||
          original.data.rows.length !== lengthOf(name)
        )
          throw Error('Missing original motion comparison')
      }
    }
    if (only && !chosen.some((mode) => mode === only)) throw Error('Invalid mode')
    for (const mode of chosen) if (!only || mode === only) await plates(api, mode)
  })
} catch (error) {
  appendFileSync(
    join(folder, 'errors.jsonl'),
    JSON.stringify({ at: new Date().toISOString(), args: process.argv.slice(2), error: String(error) }) +
      '\n',
  )
  throw error
}
