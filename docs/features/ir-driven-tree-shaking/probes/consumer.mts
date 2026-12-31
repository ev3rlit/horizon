import * as trajectoryPackage from '@everlight/trajectory'
import * as trajectory from '@everlight/trajectory/predict'
import { gait } from '@everlight/locomotion'
import * as operation from 'everlight-engine/operation'
import * as composition from 'everlight-engine/composition'
import * as gameplay from 'everlight-engine/gameplay'
import * as live from 'everlight-engine/live'
import { z } from 'zod'
import assert from 'node:assert/strict'
assert.equal(trajectoryPackage.trajectory.predict, trajectory.predict)
const predict: typeof trajectoryPackage.trajectory.predict = trajectory.predict
for (const fn of [trajectoryPackage.trajectory.predict, predict]) {
  assert.deepEqual(fn([0, 0, 0], [0, 4, 0], 1, [0, -6, 0]), [0, 1, 0])
  assert.throws(() => fn([0, 0, 0], [0, 4, 0], -1), /trajectory.horizon/)
}
const g = gait.define(1, [gait.limb('foot', 0, 0.5)])
assert.deepEqual(
  [0, 0.5, 1].map((t) => gait.stance(g, t)),
  [['foot'], [], ['foot']],
)
assert.throws(() => gait.limb('foot', 1), /gait.limb/)
assert.throws(() => gait.stance(g, NaN), /gait.phase/)
for (const fn of [
  operation.compile,
  composition.compileGame,
  gameplay.AbilityRuntime.create,
  live.bindLiveGame,
])
  assert.equal(typeof fn, 'function')
const inputs = { t: z.number() }
const plan = operation.compile(operation.math.sin(operation.inputs(inputs).t), { inputs })
assert(plan.ok)
assert.deepEqual(operation.execute(plan.value, { inputs: { t: Math.PI / 2 } }), { ok: true, value: 1 })
for (const spec of [
  '@everlight/trajectory/dist/predict.js',
  '@everlight/locomotion/gait',
  'everlight-engine/dist/core/operation/kernels.js',
]) {
  await assert.rejects(import(spec), { code: 'ERR_PACKAGE_PATH_NOT_EXPORTED' })
}
console.error('installed behavior passed')

// Run only in the isolated consumer. Emit the successful ESM imports for the full type check.
if (process.argv.includes('--list')) {
  const { readdirSync, readFileSync, existsSync } = await import('node:fs')
  const packages = [
    'everlight-engine',
    ...readdirSync('node_modules/@everlight').map((d) => '@everlight/' + d),
  ]
  for (const name of packages) {
    const root = 'node_modules/' + name + '/'
    const pkg = JSON.parse(readFileSync(root + 'package.json', 'utf8'))
    for (const [key, v] of Object.entries<string | { types: string; import: string }>(pkg.exports)) {
      if (key.endsWith('.json') || key.endsWith('.gz')) continue
      const spec = name + key.slice(1)
      for (const file of typeof v === 'string' ? [v] : Object.values(v))
        assert.ok(existsSync(root + file), spec + ' ' + file)
      try {
        await import(spec)
        console.log('import ' + JSON.stringify(spec))
      } catch (e) {
        console.error(spec, e instanceof Error ? e.message : String(e))
      }
    }
  }
}
