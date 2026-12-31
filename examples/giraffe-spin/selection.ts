import { EngineFault, type Result } from 'everlight-engine/result'

// Build failures stop the offline export with the original issue and path.
export function read<T>(result: Result<T>) {
  if (!result.ok) throw new EngineFault(result.error)
  return result.value
}
