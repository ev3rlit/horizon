import { fail } from '../ir/fault'

/** Active sensor extent. Backing-store padding, CSS size and tile borders do not count. */
export function nativeSize(width: number, height: number): readonly [number, number] {
  if (
    ![width, height, width * height].every(Number.isSafeInteger) ||
    Math.min(width, height) < 1080 ||
    Math.max(width, height) < 1920
  )
    fail(
      'trace.resolution',
      ['frame', 'size'],
      'Native rendering needs at least 1920×1080 or 1080×1920',
      { width, height },
    )
  return Object.freeze([width, height] as const)
}

/** Reject reductions even when both grids independently satisfy the minimum. */
export function verifyGrid(
  requested: readonly [number, number],
  width: number,
  height: number,
  stage: string,
) {
  nativeSize(...requested)
  if (width !== requested[0] || height !== requested[1])
    fail('trace.resolution', ['frame', stage], 'The active grid changed during rendering', {
      requested,
      width,
      height,
    })
}
