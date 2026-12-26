import { DeviceFault } from '../shared/fault'

/** Rejects what only this device cannot do; rules of every device live in `shared`. */
export function must(
  condition: unknown,
  reason: string,
  path: readonly (string | number)[],
  message: string,
  context?: Readonly<Record<string, unknown>>,
): asserts condition {
  if (!condition) throw new DeviceFault(reason, path, message, context)
}
