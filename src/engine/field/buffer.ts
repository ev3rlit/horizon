import { EngineFault, issue, type ErrorContext, type SourcePath } from '../result.js'

export type Samples = Float32Array | Float64Array

export function invalid(code: string, path: SourcePath, context: ErrorContext = {}): never {
  throw new EngineFault(issue(code, { phase: 'validation', path, context }))
}

// Read the intrinsic slots, so a shadowing accessor cannot supply the size
// or run between validation and sampling.
const typed = Object.getPrototypeOf(Float64Array.prototype)
const buffer = Object.getOwnPropertyDescriptor(typed, 'buffer')!.get!
const length = Object.getOwnPropertyDescriptor(typed, 'length')!.get!
export function sampleCount(data: Samples, path: SourcePath): number {
  if (!ArrayBuffer.isView(data) || !(data instanceof Float32Array || data instanceof Float64Array))
    invalid('field.buffer', path)
  const storage = buffer.call(data)
  if (!(storage instanceof ArrayBuffer)) invalid('field.buffer', path)
  // Reading zero elements also distinguishes an empty buffer from a
  // transferred buffer. Typed-array length is zero in both cases.
  try {
    Float64Array.prototype.values.call(data)
  } catch {
    invalid('field.buffer', path)
  }
  return length.call(data)
}
