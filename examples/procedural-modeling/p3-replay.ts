import { createReadStream } from 'node:fs'
import { createInterface } from 'node:readline'
import {
  compareModelEvaluations,
  type ModelObservation,
} from '../../packages/engine/src/modeling/index.js'
import { assets, edits } from '../../docs/features/procedural-modeling/verification/p3-reference.mts'
import { generateAsset, initial, read } from './p3-assets.js'

/** Replay only changes from the dated input sequence. The independent expected fields are checks. */
export function* fullReplay() {
  for (const asset of assets) {
    const state = { ...initial }
    let revision = 0
    for (const row of edits(asset)) {
      const { asset: id, base, field, before, value, target, expected } = row
      if (base !== revision || state[field] !== before)
        throw Error('Out-of-sequence edit ' + id + ' ' + base)
      Object.assign(state, { [field]: value })
      const result = read(generateAsset(id, state, ++revision))
      if (
        revision !== row.revision ||
        !result.report.parts.some((part) => part.id === target.join('/')) ||
        result.target.color !== expected.color ||
        result.target.capY !== expected.capY ||
        result.target.position.some((v, i) => v !== expected.position[i])
      )
        throw Error('Unexpected target ' + id + ' ' + revision)
      yield result.report
    }
  }
}

async function run() {
  const [mode, file] = process.argv.slice(2)
  if (mode === '--full') {
    for (const report of fullReplay()) console.log(JSON.stringify(report))
    return
  }
  if (mode !== '--compare' || !file) throw Error('Use --full or --compare <candidate.jsonl>')
  const lines = createInterface({ input: createReadStream(file), crlfDelay: Infinity })
  const iterator = lines[Symbol.asyncIterator]()
  let matches = 0
  try {
    for (const full of fullReplay()) {
      const next = await iterator.next()
      const candidate: ModelObservation | undefined = next.done ? undefined : JSON.parse(next.value)
      const comparison = read(compareModelEvaluations(full, candidate))
      const { scope, request } = full.input.cut
      if (comparison.status !== 'match') {
        console.log(JSON.stringify({ scope, request, ...comparison }))
        process.exitCode = 1
        return
      }
      matches++
    }
    if (!(await iterator.next()).done) throw Error('Extra candidate rows')
    console.log(JSON.stringify({ matches }))
  } finally {
    lines.close()
  }
}
if (import.meta.main) await run()
