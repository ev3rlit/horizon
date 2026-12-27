import assert from 'node:assert/strict'
import { test } from 'node:test'
import { timedSubmit } from './webgl'

test('the result covers every command through present but excludes the native flush', () => {
  const steps: string[] = []
  const proto = {
    flush() {
      steps.push('flush')
    },
  }
  const gl = Object.create(proto)
  function stop() {
    steps.push('stop')
  }
  timedSubmit(gl, stop, () => {
    steps.push('geometry', 'light', 'present')
    gl.flush()
  })
  assert.deepEqual(steps, ['geometry', 'light', 'present', 'stop', 'flush'])
  assert.equal(Object.hasOwn(gl, 'flush'), false)
  assert.throws(() => timedSubmit(gl, stop, () => {}), /exactly one/)
  assert.throws(
    () =>
      timedSubmit(gl, stop, () => {
        gl.flush()
        gl.flush()
      }),
    /exactly one/,
  )
  assert.throws(
    () =>
      timedSubmit(gl, stop, () => {
        throw Error('submit failed')
      }),
    /submit failed/,
  )
  assert.equal(gl.flush, proto.flush)
})
