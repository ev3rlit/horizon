import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { test } from 'node:test'
import { suspendContext } from '../src/host/webgl'

function device() {
  const surface = new EventTarget()
  const life = new AbortController()
  const effects: string[] = []
  const control = {
    loseContext: () => {
      effects.push('lose')
      queueMicrotask(() => {
        const allowed = surface.dispatchEvent(new Event('webglcontextlost', { cancelable: true }))
        effects.push(allowed ? 'permanent' : 'recoverable')
      })
    },
    restoreContext: () => {
      effects.push('restore')
      queueMicrotask(() => surface.dispatchEvent(new Event('webglcontextrestored')))
    },
  }
  const gl = {
    getExtension: (_key: string): typeof control | null => control,
    isContextLost: () => false,
  }
  const canvas = Object.assign(surface, { getContext: () => gl }) as unknown as HTMLCanvasElement
  const release = async () => {
    effects.push('dispose')
  }
  const suspend = () => suspendContext(canvas, life.signal, release)
  const detached = () => {
    for (const type of ['webglcontextlost', 'webglcontextrestored'])
      assert.equal(getEventListeners(surface, type).length, 0)
    assert.equal(getEventListeners(life.signal, 'abort').length, 0)
  }
  return { canvas, life, control, gl, effects, suspend, detached }
}
test('retiring a WebGL device is reversible only after the renderer has detached', async () => {
  const d = device()
  const restore = await d.suspend()
  assert.ok(restore)
  assert.deepEqual(d.effects, ['dispose', 'lose', 'recoverable'])
  d.detached()
  await restore()
  assert.deepEqual(d.effects, ['dispose', 'lose', 'recoverable', 'restore'])
  d.detached()
  // A later browser-initiated loss must not be handled as an intentional one.
  assert.equal(d.canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true })), true)
})
test('a missing extension or already lost context never initiates voluntary retirement', async () => {
  for (const reason of ['missing', 'lost']) {
    const d = device()
    if (reason === 'missing') d.gl.getExtension = () => null
    else d.gl.isContextLost = () => true
    assert.equal(await d.suspend(), undefined)
    assert.deepEqual(d.effects, [])
    d.detached()
  }
})
test('closing a tab during context loss or restoration unblocks the queue and removes listeners', async () => {
  const first = device()
  first.control.loseContext = () => first.life.abort()
  const cancelled = await first.suspend()
  await cancelled?.()
  assert.deepEqual(first.effects, ['dispose'])
  first.detached()
  const other = device()
  const restore = await other.suspend()
  assert.ok(restore)
  other.control.restoreContext = () => other.life.abort()
  await restore()
  other.detached()
})
test('a rejected WebGL transition leaves no outstanding listener', async () => {
  const d = device()
  d.control.loseContext = () => {
    throw new Error('failed to retire')
  }
  await assert.rejects(d.suspend(), /failed to retire/)
  d.detached()
})
