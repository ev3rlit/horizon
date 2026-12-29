import type { LiveOwner, LiveParams } from 'everlight-engine/live'
/** Bind single-file output slots in a private directory owned by the launcher. */
export function exportSlots(
  directory?: string,
  names?: string[],
): {
  names: string[]
  write(owner: LiveOwner, params: LiveParams, canCommit?: () => void): Promise<unknown>
}
