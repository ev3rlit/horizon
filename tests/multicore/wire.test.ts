import { test } from 'node:test'
import assert from 'node:assert/strict'

test('C1/R2 • byte ceilings for messages and replies', async () => {
  const { verifyWire } = await import(new URL('./wire.mjs', import.meta.url).href)
  await verifyWire(assert)
})

test('R2 • checkpoint bytes, reserved fields and transferred UTF-8 chunk boundaries', async () => {
  const { verifyCheckpointWire } = await import(new URL('./wire.mjs', import.meta.url).href)
  verifyCheckpointWire(assert)
})
