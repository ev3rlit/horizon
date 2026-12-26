import { appendFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { exclusive } from './guard'
import { folder, freeze } from './freeze'
import { gates } from './gates'

async function main() {
  const [step, api] = process.argv.slice(2)
  if (step === 'freeze') return freeze()
  if (api !== 'webgpu' && api !== 'webgl2') throw Error('Expected webgpu or webgl2')
  mkdirSync(folder, { recursive: true })
  try {
    await exclusive(async () => {
      if (step === 'gates') return gates(api)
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
