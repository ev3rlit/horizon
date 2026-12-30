// Rebuild or check the derived evidence. This never starts workers or measures ticks.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const here = import.meta.dirname
const dir = resolve(process.env.STEADY_OUT ?? here)
const mode = process.argv[2] ?? 'check'
assert(['check', 'write'].includes(mode))
const run = (file, ...args) => {
  const py = file.endsWith('.py')
  return execFileSync(
    py ? (process.env.PYTHON ?? 'python3') : process.execPath,
    [...(py ? ['-B'] : []), join(here, file), ...args],
    {
      cwd: here,
      env: { ...process.env, STEADY_OUT: dir },
      encoding: 'utf8',
    },
  )
}
const save = (name, text) => {
  const file = join(dir, name)
  if (mode === 'write') writeFileSync(file, text)
  else assert.equal(readFileSync(file, 'utf8'), text, name)
  return text
}
run('report.mjs', mode)
const audit = JSON.parse(save('verified.json', run('verify.py')))
const world = JSON.parse(save('worlds.json', run('worlds.mjs')))
const grid = JSON.parse(save('terrain.json', run('terrain.mjs')))
assert.equal(world.decisions, audit.reference.events)
assert.equal(world.worldRows, 10512 * 11)
assert.equal(grid.triples, 10512 * 4)
assert.equal(audit.reference.seriesTriples, 10512 * 6)
save('windows.svg', run('figure.py'))
console.log(
  JSON.stringify(
    {
      tables: audit.tables,
      totals: audit.totals,
      decisions: world.decisions,
      terrain: grid.triples,
      series: audit.reference.seriesTriples,
      corruptionsRejected: audit.rejectedCorruptions,
    },
    null,
    2,
  ),
)
