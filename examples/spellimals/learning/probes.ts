import { writeFileSync } from 'node:fs'
import { start, next, simulate, verdict } from '../journey'
import { select } from './draft'
import { draft, observe } from './task'

const file = process.argv[2]
if (!file) throw Error('probes.ts OUTPUT_FILE')
const probes = [],
  records = []
for (let seed = 110000; seed < 110016; seed++) {
  let game = start(seed),
    report = simulate(game)
  const actions: number[] = []
  while (game.round < 5) {
    const options = draft(game)
    probes.push({ observation: observe(game, report, options), mask: options.mask })
    actions.push(options.auto)
    game = next(game, report, select(options, options.auto))
    report = simulate(game)
  }
  records.push(JSON.stringify({ seed, ...game, actions, verdict: verdict(report) }))
}
writeFileSync(file, JSON.stringify(probes), { flag: 'wx' })
writeFileSync(file + '.ndjson', records.join('\n') + '\n', { flag: 'wx' })
console.log({ probes: probes.length, records: records.length })
