import test from 'node:test'

// Run the same versioned inputs and hand-computed expectations from CI and the documentation.
test('hybrid HDR, moving ground, adaptive views and sky compose on both device plans', async () => {
  await import(new URL('../../../docs/features/graphics/v1/contract.check.mjs', import.meta.url).href)
})
