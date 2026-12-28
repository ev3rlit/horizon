import assert from 'node:assert/strict'
import { test } from 'node:test'
import { projectMath } from '../packages/engine/src/modeling/project-math.js'
import { compile, execute, math, vector } from '../packages/engine/src/operation/index.js'
import { value } from './support/operation.js'

const ops = projectMath()
const run = (key: string, ...args: unknown[]) => ops.get(key)!(...args)

test('prebound record arithmetic keeps reference argument order and intermediate IEEE signs', () => {
  for (const [x, y] of [
    [8.15, 1.47],
    [-1.095, 6],
    [0.11, 0.15],
  ]) {
    for (const [key, expr] of Object.entries({
      '+': math.add(x, y),
      '-': math.subtract(x, y),
      '*': math.multiply(x, y),
      '/': math.divide(x, y),
      '%': math.remainder(x, y),
      min: math.minimum(x, y),
      max: math.maximum(x, y),
      atan2: math.atan2(x, y),
      sin: math.sin(x),
      cos: math.cos(x),
      tan: math.tan(x),
      round: math.round(x),
      neg: math.negate(x),
    }))
      assert.equal(run(key, x, y), value(execute(value(compile(expr)), {})), key)
  }
  assert.ok(Object.is(run('%', -24, 12), -0))
  assert.ok(Object.is(run('neg', 0), -0))
  assert.ok(Object.is(run('sin', -0), -0))
  assert.equal(run('atan2', -0, -1), -Math.PI)
  assert.throws(() => run('/', 1, 0))
})
test('prototype frames use the affine kernels and ordered tangent normalization', () => {
  const a = [0.121, -0.667, 0.237],
    b = [-1.74, 0.37, -0.96]
  for (const [key, expr] of Object.entries({
    sub: vector.subtract(a, b),
    cross: vector.cross(a, b),
    addScaledVector: vector.add(a, vector.scale(b, 0.8)),
  }))
    assert.deepEqual(run(key, a, b, 0.8), value(execute(value(compile(expr)), {})))
  const [x, y, z] = a,
    s = 1 / Math.sqrt(x * x + y * y + z * z)
  assert.deepEqual(run('normalize', a), [x * s, y * s, z * s])
  assert.throws(() => run('normalize', [0, 0, 0]))
  assert.throws(() => run('cross', [1, 2], b))
  assert.throws(() => run('get', {}, 'constructor'))
  assert.throws(() => run('get', { prototype: 1 }, 'prototype'))
  assert.equal(run('get', { height: 9 }, 'height'), 9)
  assert.deepEqual(run('reverse', a), [...a].reverse())
  assert.equal(a[0], x)
})
