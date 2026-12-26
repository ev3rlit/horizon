import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { EngineFault } from '../src/engine'
import type { ValueType } from '../src/ir/types'
import { elementLayout, packUniforms, uniformLayout, viewLayout } from '../src/shader'

const fields = (types: Readonly<Record<string, ValueType>>) =>
  Object.entries(types).map(([name, type]) => ({ name, type }))
const offsets = ({ fields, size }: ReturnType<typeof uniformLayout>) => [
  ...fields.map(({ offset }) => offset),
  size,
]
const fails = (work: () => unknown, code: string) =>
  assert.throws(work, (error) => error instanceof EngineFault && error.data.code === `render.${code}`)

describe('memory layout', () => {
  it('places fields as WGSL and std140 both do', () => {
    const mixed = fields({ a: 'f32', b: 'vec3f', c: 'f32', d: 'vec2f', e: 'mat3x3f', f: 'u32' })
    assert.deepEqual(offsets(uniformLayout(mixed)), [0, 16, 28, 32, 48, 96, 112])
    const lists = fields({ a: 'vec2u', b: 'array<vec4f,3>', c: 'array<mat4x4f,2>', d: 'i32' })
    assert.deepEqual(offsets(uniformLayout(lists)), [0, 16, 64, 192, 208])
  })

  it('packs buffer elements as tightly as their fields allow', () => {
    assert.equal(elementLayout(fields({ a: 'f32', b: 'u32', c: 'i32' })).size, 12)
    assert.equal(uniformLayout(fields({ a: 'f32' })).size, 16)
    assert.equal(elementLayout(fields({ a: 'vec2f', b: 'f32' })).size, 16)
    assert.equal(viewLayout.size % 16, 0)
  })

  it('writes little-endian values and leaves gaps at zero', () => {
    const layout = uniformLayout(fields({ on: 'u32', at: 'vec3f', turn: 'mat3x3f', step: 'i32' }))
    const turn = new Float32Array([1, 2, 3, 4, 5, 6, 7, 8, 9])
    const bytes = packUniforms(layout, { on: true, at: [1, 2, 3], turn, step: -2, extra: 5 })
    const view = new DataView(bytes.buffer)
    assert.equal(bytes.length, layout.size)
    assert.equal(view.getUint32(0, true), 1)
    assert.deepEqual(
      [16, 20, 24].map((at) => view.getFloat32(at, true)),
      [1, 2, 3],
    )
    const columns = Array.from({ length: 12 }, (_, i) => view.getFloat32(32 + i * 4, true))
    assert.deepEqual(columns, [1, 2, 3, 0, 4, 5, 6, 0, 7, 8, 9, 0])
    assert.equal(view.getInt32(80, true), -2)
  })

  it('writes into memory that already exists', () => {
    const layout = uniformLayout(fields({ gain: 'f32' }))
    const memory = new Uint8Array(64)
    const part = memory.subarray(32, 48)
    assert.equal(packUniforms(layout, { gain: 1.5 }, part), part)
    assert.equal(new DataView(memory.buffer).getFloat32(32, true), 1.5)
    fails(() => packUniforms(layout, { gain: 1 }, new Uint8Array(8)), 'uniformSize')
  })

  it('rejects missing and misshapen values', () => {
    const layout = uniformLayout(fields({ at: 'vec3f' }))
    fails(() => packUniforms(layout, {}), 'uniformMissing')
    fails(() => packUniforms(layout, { at: [1, 2] }), 'uniformLength')
    fails(() => packUniforms(layout, { at: 1 }), 'uniformLength')
    fails(() => uniformLayout([...layout.fields, ...layout.fields]), 'duplicateField')
    fails(() => uniformLayout(fields({ x: 'vec5f' as ValueType })), 'valueType')
  })
})
