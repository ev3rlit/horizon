// Check the design template in a separate process using this checkout's tsconfig paths.
// This fixture neither opens a live session nor tests an installed package.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { declarationWriter } from 'everlight-engine/authoring'
import {
  game,
  functions,
  lambda,
  partial,
  invoke,
  multiply,
  entity,
  component,
  derive,
  ref,
  when,
  event,
  increment,
  payload,
  compileGame,
} from 'everlight-engine/composition'

const scaled = lambda(['amount', 'rate'], ({ amount, rate }) => multiply(amount, rate))
const critical = partial(
  lambda(['rate', 'amount'], ({ rate, amount }) => invoke('scaled', amount, rate)),
  3,
)
const { ir } = compileGame(
  game(
    functions({ scaled, critical }),
    entity(
      'Hero',
      component('hp', 100),
      derive('power', invoke('critical', ref('hp'))),
      when(event('hit'), increment('hp', multiply(-1, invoke('critical', payload())))),
    ),
  ),
)
const saved = declarationWriter('json')(ir)
assert.ok(saved.ok)
const contract = readFileSync(new URL('../../contract.ko.md', import.meta.url), 'utf8')
const template = contract.split('```ts\n')[1].split('\n```')[0]
assert.equal(template.split('SOURCE_LITERAL').length, 2)
const dir = mkdtempDisposableSync(join(tmpdir(), 'lr02-template-'))
try {
  const module = template.replace('SOURCE_LITERAL', () => JSON.stringify(saved.value))
  writeFileSync(join(dir.path, 'rule.mts'), module)
  const test = `
import assert from 'node:assert/strict'
import { compileGame, ref } from 'everlight-engine/composition'
import { create, plan } from './rule.mts'
const changed = structuredClone(plan().ir)
assert.equal(changed.functions.critical.bound.rate, 3)
assert.equal(changed.functions.critical.body.function, 'scaled')
changed.functions.critical.bound.rate = 2
for (const [run, damage, expected] of [
  [create(), 10, [70, 210]], [create(), 7, [79, 237]], [compileGame(changed).create(), 10, [80, 160]]
]) {
  assert.equal(run.read(ref('Hero', 'hp')), 100)
  run.send('hit', damage)
  assert.deepEqual([run.read(ref('Hero', 'hp')),run.read(ref('Hero', 'power'))], expected)
}
console.log('fresh process (tsx paths): 70/210, 79/237, re-edited 80/160')
`
  const path = join(dir.path, 'check.mts')
  writeFileSync(path, test)
  execFileSync(process.execPath, ['--import', 'tsx', path], { stdio: 'inherit' })
} finally {
  dir.remove()
}
