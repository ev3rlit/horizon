import { execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { join } from 'node:path'
import { session } from '../session'
import { ready } from '../gates'
import { exclusive, limits } from '../guard'
import { digest, folder, load } from '../freeze'
import { driver, diagnostic } from '../profile'
import { modes, lengthOf, type TestMode } from './motion'
import type { Api } from '../route'
import { airCount, airModes, type AirMode } from './air'
import { surveyCount, scenes, type Survey } from './survey'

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
  stage === 'motion'
    ? '68213f5148910a2688238c43b66fee4f23484d88'
    : execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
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

async function plates(api: Api, mode: TestMode) {
  const input = digest(readFileSync('examples/rendering/graphics/recovery/motion.ts'))
  const path = join(folderOf(api), mode + '.json')
  if (existsSync(path)) {
    const old = JSON.parse(readFileSync(path, 'utf8'))
    verify(old, input)
    if (old.data.mode !== mode || old.data.rows.length !== lengthOf(mode))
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

async function sample(api: Api, mode: Survey | AirMode) {
  const air = mode === 'airFull' || mode === 'airPrefix'
  const count = air ? airCount : surveyCount(mode)
  const input = digest(
    readFileSync('examples/rendering/graphics/recovery/' + (air ? 'air' : 'survey') + '.ts'),
  )
  const path = join(folderOf(api), mode + '.json')
  if (existsSync(path)) {
    const old = JSON.parse(readFileSync(path, 'utf8'))
    verify(old, input)
    if (old.data.mode !== mode || old.data.rows.length !== count) throw Error('Incomplete prior probe')
    return
  }
  const height = air ? 90 : 180
  const result = await session({ api, height, input, path, validation }, async (call, record) => {
    if (air) await call('startAir', mode, limits.scene)
    else await call('startSurvey', mode, limits.scene)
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
    if (stage === 'survey' || stage === 'air') {
      const list = stage === 'survey' ? scenes : airModes
      if (only && !list.some((mode) => mode === only)) throw Error('Invalid probe mode')
      for (const mode of list) if (!only || only === mode) await sample(api, mode)
      return
    }
    if (stage !== 'motion') throw Error('Unknown validation stage')
    if (only && !modes.some((mode) => mode === only)) throw Error('Invalid mode')
    for (const mode of modes) if (!only || mode === only) await plates(api, mode)
  })
} catch (error) {
  appendFileSync(
    join(folder, 'errors.jsonl'),
    JSON.stringify({ at: new Date().toISOString(), args: process.argv.slice(2), error: String(error) }) +
      '\n',
  )
  throw error
}
