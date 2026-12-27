import { appendFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { exclusive } from './guard'
import { folder, freeze } from './freeze'
import { gates } from './gates'
import { series } from './series'
import { compare } from './compare'
import { heights, modes } from './route'
import { driver } from './profile'
import { pairs } from './pairs'

async function main() {
  const [step, api, height, mode, version = 'baseline'] = process.argv
    .slice(2)
    .filter((arg) => !arg.startsWith('--'))
  if (step === 'freeze') return freeze()
  if (api !== 'webgpu' && api !== 'webgl2') throw Error('Expected webgpu or webgl2')
  if (driver.name === 'review') {
    if (step !== 'gates' || api !== 'webgpu')
      throw Error('WebGPU review is for new prerequisite readbacks only')
  } else if (driver.name !== 'default' && api !== 'webgl2')
    throw Error('Expected WebGL 2 for this profile')
  if (step === 'compare' || step === 'cross' || step === 'prior') {
    const h = heights.find((value) => String(value) === height)
    const m = modes.find((value) => value === mode)
    if (!h || !m || !/^\w+$/.test(version)) throw Error('Specify a size, mode and build')
    return console.log(compare(api, h, m, version, step === 'cross', step === 'prior'))
  }
  mkdirSync(folder, { recursive: true })
  try {
    await exclusive(async () => {
      if (step === 'gates') return gates(api)
      if (step === 'capture-set' && height === '720') {
        for (const size of heights) {
          if (size > 720) break
          await series(api, 'capture', String(size), mode, version)
        }
        return
      }
      if (step === 'pair') return pairs(api, height, mode, version)
      if (step === 'capture' || step === 'cost') return series(api, step, height, mode, version)
      throw Error('Unknown stage')
    })
  } catch (error) {
    appendFileSync(
      join(folder, 'errors.jsonl'),
      JSON.stringify({
        at: new Date().toISOString(),
        args: process.argv.slice(2),
        error: String(error),
      }) + '\n',
    )
    throw error
  }
}
await main()
