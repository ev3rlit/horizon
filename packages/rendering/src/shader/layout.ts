import type { BufferField, ValueType } from '../ir/types'
import { fail, type Path } from './fault'
import type { Layout, LayoutField } from './types'
import { viewFields } from './view'

export type Shape = Readonly<{
  size: number
  align: number
  scalar: 'f32' | 'i32' | 'u32'
  /** Numbers per column, columns, and bytes from one column to the next. */
  rows: number
  columns: number
  stride: number
}>

const shapes = new Map<string, Shape>()

/** Size, alignment and composition of a value in memory. */
export function shapeOf(type: ValueType): Shape {
  const known = shapes.get(type)
  if (known) return known
  let shape: Shape
  const array = /^array<(vec4f|mat4x4f),([1-9]\d*)>$/.exec(type)
  const vector = /^vec([234])([fiu])$/.exec(type)
  if (array) {
    const item = shapeOf(array[1] as ValueType)
    const count = Number(array[2])
    shape = { ...item, size: item.size * count, columns: item.columns * count }
  } else if (vector) {
    const rows = Number(vector[1])
    const scalar = ({ f: 'f32', i: 'i32', u: 'u32' } as const)[vector[2] as 'f' | 'i' | 'u']
    shape = { size: rows * 4, align: rows === 2 ? 8 : 16, scalar, rows, columns: 1, stride: rows * 4 }
  } else if (type === 'mat3x3f')
    shape = { size: 48, align: 16, scalar: 'f32', rows: 3, columns: 3, stride: 16 }
  else if (type === 'mat4x4f')
    shape = { size: 64, align: 16, scalar: 'f32', rows: 4, columns: 4, stride: 16 }
  else if (type === 'f32' || type === 'i32' || type === 'u32')
    shape = { size: 4, align: 4, scalar: type, rows: 1, columns: 1, stride: 4 }
  else fail('valueType', [], `Unknown value type ${String(type)}`, { type: String(type) })
  shapes.set(type, shape)
  return shape
}

const roundUp = (value: number, step: number) => Math.ceil(value / step) * step

function place(fields: readonly BufferField[], minimum: number, path: Path): Layout {
  let end = 0
  let align = minimum
  const placed: LayoutField[] = []
  for (const { name, type } of fields) {
    if (placed.some((field) => field.name === name))
      fail('duplicateField', path, `The field ${name} is declared twice`, { field: name })
    const shape = shapeOf(type)
    const offset = roundUp(end, shape.align)
    placed.push({ name, type, offset, size: shape.size })
    end = offset + shape.size
    align = Math.max(align, shape.align)
  }
  return { size: roundUp(end, align), fields: placed }
}

/** Places fields in a uniform block. The result holds for WGSL and for std140. */
export const uniformLayout = (fields: readonly BufferField[], path: Path = []): Layout =>
  place(fields, 16, path)

/** Places the fields of one buffer element. `size` is the distance between elements. */
export const elementLayout = (fields: readonly BufferField[], path: Path = []): Layout =>
  place(fields, 4, path)

/** Layout of the `view` block that every program can read. */
export const viewLayout: Layout = uniformLayout(viewFields.map(([name, type]) => ({ name, type })))

export type PackValue = number | boolean | ArrayLike<number>

/** Writes named values as the bytes of a uniform block. Every field of the layout needs a
 * value; other names are left out, because a program only keeps the uniforms it uses.
 * A mat3x3f takes 9 numbers by column. `into` avoids an allocation per frame. */
export function packUniforms(
  layout: Layout,
  values: Readonly<Record<string, PackValue>>,
  into: Uint8Array = new Uint8Array(layout.size),
): Uint8Array {
  if (into.byteLength < layout.size)
    fail('uniformSize', [], `The block needs ${layout.size} bytes`, { bytes: into.byteLength })
  const view = new DataView(into.buffer, into.byteOffset, into.byteLength)
  for (const field of layout.fields) {
    const value = values[field.name]
    if (value === undefined)
      fail('uniformMissing', [field.name], `The uniform ${field.name} has no value`, {
        type: field.type,
      })
    const { scalar, rows, columns, stride } = shapeOf(field.type)
    const single = typeof value === 'number' || typeof value === 'boolean'
    const count = single ? 1 : value.length
    if (count !== rows * columns)
      fail(
        'uniformLength',
        [field.name],
        `${field.type} takes ${rows * columns} numbers, not ${count}`,
        {
          type: field.type,
          given: count,
        },
      )
    for (let column = 0, i = 0; column < columns; column++)
      for (let row = 0; row < rows; row++, i++) {
        const at = field.offset + column * stride + row * 4
        const number = single ? Number(value) : value[i]
        if (scalar === 'f32') view.setFloat32(at, number, true)
        else if (scalar === 'i32') view.setInt32(at, number, true)
        else view.setUint32(at, number, true)
      }
  }
  return into
}
