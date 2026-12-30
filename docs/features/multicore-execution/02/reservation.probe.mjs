// Run explicitly. 02 records the pre-fix behavior. 03 must pass the assertion unchanged.
import assert from 'node:assert/strict'
import { worldPool } from '../../../../packages/engine/src/worlds/pool.ts'

const pool = worldPool(2, () => assert.fail('reservation must not start work'))
const busy = (e) => e.data.code === 'world.workerBusy'
try {
  const releaseA = pool.reserve()
  assert.throws(() => pool.reserve(), busy)
  releaseA()
  const releaseB = pool.reserve()
  releaseA()
  assert.throws(() => pool.reserve(), busy, 'the stale release of A must leave B reserved')
  releaseB()
  const releaseC = pool.reserve()
  releaseB()
  assert.throws(() => pool.reserve(), busy, 'the stale release of B must leave C reserved')
  releaseC()
  console.log('C3: stale releases cannot free a newer reservation')
} finally {
  await pool.close()
}
