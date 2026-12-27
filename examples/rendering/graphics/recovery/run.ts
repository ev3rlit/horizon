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

const [api, stage, only] = process.argv.slice(2).filter((v) => !v.startsWith('--'))
if (
  (api !== 'webgpu' && api !== 'webgl2') ||
  driver.name !== (api === 'webgpu' ? 'review' : 'staged') ||
  diagnostic
)
  throw Error('Use webgpu --review or webgl2 --staged after qualification')
const validation = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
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

try {
  await exclusive(async () => {
    if (!ready(api, route)) throw Error('Missing hardware qualification')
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
