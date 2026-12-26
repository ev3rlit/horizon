import assert from 'node:assert/strict'
import { test } from 'node:test'
import { neighbourhood } from './exposure'

test('a reveal in screen coordinates need not be a newly visible point in the world', () => {
  const at = (pixel: number, seq = 120) => neighbourhood(720, 'temporal', seq, pixel)
  assert.equal(at(533157), 'edge')
  assert.equal(at(533198), 'background')
  assert.equal(at(533201), 'unknown')
  assert.equal(at(572884), 'covered')
  assert.equal(at(533164, 123), 'foreground')
  assert.throws(() => at(0), /Invalid background/)
})
