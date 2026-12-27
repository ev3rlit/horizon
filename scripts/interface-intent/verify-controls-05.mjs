// Exercise direct callers on both cores without preparing another timing run.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, symlinkSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { coreHash, options, scratch } from './prepare.mjs'
import { before, controls, hash } from './protocol.mjs'

mkdirSync(scratch, { recursive: true })
const dir = mkdtempSync(join(scratch, 'controls-05-'))
const archive = join(dir, 'before.tar')
execFileSync('git', [
  'archive',
  '-o',
  archive,
  before,
  'packages/engine/src',
  'package.json',
  'tsconfig.json',
  'tsconfig.core.json',
])
execFileSync('tar', ['-xf', archive, '-C', dir])
execFileSync('node_modules/.bin/tsc', ['-p', join(dir, 'tsconfig.core.json')], { stdio: 'inherit' })
const example = 'examples/interface-intent'
const run = (file) => execFileSync(process.execPath, [...options, file], { encoding: 'utf8' })
const direct = run(join(example, 'direct.ts'))
const headless = run(join(example, 'headless.ts'))
assert.equal(hash(direct), controls.direct)
assert.equal(hash(headless), controls.demo)
const cores = {}
for (const [name, root] of [
  ['before', dir],
  ['off', '.'],
]) {
  const dest = join(dir, name)
  const core = resolve(root, 'dist/core')
  cores[name] = coreHash(core)
  mkdirSync(join(dest, example), { recursive: true })
  mkdirSync(join(dest, 'packages/engine'), { recursive: true })
  symlinkSync(core, join(dest, 'packages/engine/src'), 'dir')
  for (const file of ['direct.ts', 'scout-domain.ts', 'shop-network.ts']) {
    copyFileSync(join(example, file), join(dest, example, file))
  }
  assert.equal(run(join(dest, example, 'direct.ts')), direct, name)
}
assert.equal(cores.before, controls.beforeJs)
assert.notEqual(cores.before, cores.off)
const { recovery, purchase } = JSON.parse(headless)
const baseline = JSON.parse(direct)
assert.deepEqual(recovery.command, baseline.recovery[1].command)
for (const when of ['immediate', 'final']) {
  const {
    values: { hp, potions },
    condition,
  } = recovery[when]
  assert.deepEqual({ hp, potions, satisfied: condition }, baseline.recovery[1][when])
}
assert.deepEqual(
  {
    receipt: purchase.initial.receipt,
    state: purchase.state,
    outputs: purchase.outputs,
    frames: [purchase.delayed, purchase.fresh],
  },
  baseline.purchase,
)
console.log(JSON.stringify({ before, cores, direct: hash(direct), headless: hash(headless) }))
