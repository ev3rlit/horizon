import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { limits } from './guard'
import { load } from './freeze'
import { driver } from './profile'
import { session } from './session'
import type { Api } from './route'
import type { DayRow } from './page'

const probes = ['field', 'sky', 'cells', 'visibility'] as const
const days = ['first', 'short', 'half-1', 'half-2', 'base-1', 'base-2'] as const
const pathOf = (api: Api, name: string) => join(driver.path, 'gates', api, name + '.json')

export function ready(api: Api, input: string) {
  for (const part of [...probes, ...days]) {
    const result = JSON.parse(readFileSync(pathOf(api, part), 'utf8'))
    if (result.api !== api || result.input !== input || result.data.pass !== true)
      throw Error('Missing gate ' + part)
  }
}
export async function gates(api: Api) {
  const { input } = load(180)
  for (const name of probes) {
    const path = pathOf(api, name)
    if (existsSync(path)) {
      if (JSON.parse(readFileSync(path, 'utf8')).data.pass !== true) throw Error('Check ' + path)
      continue
    }
    const result = await session({ api, path, height: 180, input }, async (call, record) => {
      const values = await call('small', name, limits.small)
      record(values)
      const pass = !(('pass' in values && !values.pass) || ('passed' in values && !values.passed))
      return { values, pass }
    })
    console.log(
      api,
      name,
      JSON.stringify(result.gpu.adapter),
      'timer',
      result.gpu.timer,
      result.data.pass,
    )
    if (!result.data.pass) throw Error('Check ' + path)
  }
  for (const name of days) {
    const path = pathOf(api, name)
    if (existsSync(path)) {
      if (JSON.parse(readFileSync(path, 'utf8')).data.pass !== true) throw Error('Check ' + path)
      continue
    }
    const scene = name.startsWith('half') ? 'half' : 'base'
    const height = scene === 'half' ? 90 : 180
    const frames = name === 'first' ? 1 : name === 'short' ? 5 : 31
    const result = await session({ api, path, height, input }, async (call, record) => {
      const rounds = []
      for (let i = 0; i < (frames === 31 ? 6 : 1); i++) {
        const role = frames !== 31 || i === 5 ? 'capture' : i ? 'cost' : 'warmup'
        const readyMs = await call('startDay', scene, limits.scene)
        record({ role, i, readyMs })
        const sequence: Omit<DayRow, 'pixels'>[] = []
        for (let j = 0; j < frames; j++) {
          const { pixels, ...row } = await call('day', role === 'capture')
          if (row.seq !== j || row.revision !== 2 * j + 1) throw Error('Day sequence mismatch')
          const { timing } = row
          record({ ...row, timing: timing && { ...timing, passes: undefined } })
          if (role === 'capture') {
            if (!pixels) throw Error('Empty day readback')
            mkdirSync(path + '.frames', { recursive: true })
            writeFileSync(join(path + '.frames', j + '.gz'), gzipSync(Buffer.from(pixels, 'base64')))
          }
          sequence.push(row)
        }
        const released = await call('endDay')
        rounds.push({ role, readyMs, sequence, released })
      }
      const later = rounds.filter((r) => r.role === 'cost').flatMap((r) => r.sequence.slice(1))
      const valid = later.filter((r) => r.timing?.gpu != null).length
      return { rounds, valid, pass: frames !== 31 || (later.length === 120 && valid >= 114) }
    })
    console.log(api, name, result.data.valid, result.data.pass)
    if (!result.data.pass) throw Error('Insufficient day measurements ' + path)
  }
  ready(api, input)
}
