import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { replay, resume } from './journey'
import { nodeCount } from './spell'

const files = process.argv.slice(2)
if (!files.length) throw Error('Pass one or more Spellimals replay JSON files')
for (const file of files) {
  const log: unknown = JSON.parse(await readFile(file, 'utf8'))
  const verified = replay(log)
  assert.deepEqual(verified, resume(log))
  const { turns, seed } = verified.log
  const { units } = verified.party.dawn
  console.log(
    JSON.stringify({
      file,
      seed,
      rounds: turns.length,
      frames: turns.reduce((t, r) => t + r.frame, 0),
      victories: turns.filter((t) => t.outcome === 'dawn').length,
      draws: turns.filter((t) => t.outcome === 'draw').length,
      recruits: units.length - 3,
      largestTree: Math.max(...units.map((u) => nodeCount(u.spell))),
    }),
  )
}
