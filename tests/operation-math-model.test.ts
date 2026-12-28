import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import {
  collection,
  math,
  inputs,
  compile,
  execute,
  list,
  type Operation,
} from '../packages/engine/src/operation/index.js'
import { type Result } from '../packages/engine/src/result.js'

test('atan2 keeps its branch through JSON negative zero normalization', () => {
  const p = read(compile(math.atan2(-0, -1)))
  const saved = read(compile(JSON.parse(JSON.stringify(p.document))))
  assert.equal(read(execute(p, {})), Math.PI)
  assert.equal(read(execute(saved, {})), Math.PI)
})

function read<T>(v: Result<T>) {
  if (!v.ok) throw Error(JSON.stringify(v.error))
  return v.value
}

test('scalar modeling calls survive a document round trip and compose with ranges', () => {
  const {
    sin,
    cos,
    tan,
    asin,
    acos,
    atan,
    atan2,
    pow,
    exp,
    log,
    ceil,
    sign,
    fract,
    smoothstep,
    radians,
    degrees,
  } = math
  const expr = list(
    sin(radians(90)),
    cos(0),
    tan(0),
    degrees(asin(1)),
    degrees(acos(-1)),
    degrees(atan(1)),
    degrees(atan2(1, -1)),
    pow(3, 2),
    exp(log(1)),
    ceil(-1.9),
    sign(-2),
    fract(-2.75),
    smoothstep(1, 3, 2),
    smoothstep(1, 3, 0),
    smoothstep(1, 3, 4),
  )
  const p = read(compile(expr))
  const restored = read(compile(JSON.parse(JSON.stringify(p.document))))
  assert.deepEqual(
    read(execute(restored, { inputs: {} })),
    [1, 1, 0, 90, 180, 45, 135, 9, 1, -1, -1, 0.25, 0.5, 0, 1],
  )
  const rows = collection.map(collection.range(0, 4), (i) =>
    math.round(cos(radians(math.multiply(i, 90)))),
  )
  assert.deepEqual(
    read(execute(read(compile(rows)), { inputs: {} })).map((n) => n || 0),
    [1, 0, -1, 0],
  )
})
test('non-real and overflow cases have domain errors, and a failed refresh retains previous output', () => {
  for (const expr of [
    math.log(0),
    math.asin(2),
    math.acos(-2),
    math.exp(1000),
    math.pow(-1, 0.5),
  ] as Operation<number>[]) {
    const result = execute(read(compile(expr)), { inputs: {} })
    assert.equal(!result.ok && result.error.code, 'math.domain')
  }
  const schema = { end: z.number() }
  let end = 2
  const session = read(
    read(compile(math.smoothstep(0, inputs(schema).end, 1), { inputs: schema })).open({
      inputs: { end: () => end },
    }),
  )
  try {
    assert.equal(session.read(), 0.5)
    end = 0
    const bad = session.refresh()
    assert.equal(!bad.ok && bad.error.code, 'math.interval')
    assert.equal(session.read(), 0.5)
    end = 1
    assert.equal(read(session.refresh()), 1)
  } finally {
    session.dispose()
  }
})
