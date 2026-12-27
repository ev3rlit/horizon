// Intentionally executable with bare Node. No game, model or transport dependency.
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
const sign = { dawn: 1, dusk: -1, draw: 0 }
export function score(record, intermediate = 0.1) {
  const turns = record.log?.turns
  if (!Array.isArray(turns) || turns.length !== 4 || !Number.isFinite(intermediate))
    throw Error('Expected four decisions and finite weight')
  const results = [...turns.slice(1), record.verdict].map((v, i) => {
    if (!v || !Object.hasOwn(sign, v.outcome)) throw Error('Missing result at round ' + (i + 2))
    return sign[v.outcome]
  })
  const early = results.slice(0, 3).reduce((x, y) => x + y, 0)
  return intermediate === 0.1 ? (early + results[3] * 10) / 10 : early * intermediate + results[3]
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [file, weight = '0'] = process.argv.slice(2)
  if (!file || !weight.trim()) throw Error('rescore.mjs JOURNEYS.ndjson [INTERMEDIATE_WEIGHT]')
  for (const line of readFileSync(file === '-' ? 0 : file, 'utf8')
    .trim()
    .split('\n')) {
    const r = JSON.parse(line)
    console.log(
      JSON.stringify({ seed: r.seed, id: r.id, original: score(r), revised: score(r, Number(weight)) }),
    )
  }
}
