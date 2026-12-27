import assert from 'node:assert/strict'
import { join } from 'node:path'
import { verify as verifyP2 } from './p2-measure.mjs'
import { base, json, recalculate } from './protocol.mjs'

/** Read the endpoint-binding data set without changing the byte-pinned historical driver. */
export function verify(stage = '04a') {
  if (stage === 'p2-04a') return verifyP2(join(base, 'bound', stage))
  assert.match(stage, /^04(?:a|b-[123])$/)
  const dir = join(base, 'bound', stage)
  assert.equal(json(join(dir, 'context.json')).stage, stage)
  const summary = recalculate(dir)
  assert.deepEqual(summary, json(join(dir, 'summary.json')))
  return summary
}

if (process.argv[1] === import.meta.filename) console.log(verify(process.argv[2]))
